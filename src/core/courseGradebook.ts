import { parseCsv, toCsv } from './csv';
import { parsePoints } from './gradebook';
import { questionsWithoutPoints } from './regions';
import type { KeyDoc, ManifestEntry, Question } from './types';

// Single course gradebook: one row per (class, student_id), one segment per assignment.
// Columns, grouped per assignment: q_<assignment>_<qid>..., <assignment>_total, <assignment>_max, <assignment>_percent, <assignment>_stale.
// A segment is either present (points, blank = not graded yet, or Missing = nothing handed in) or N/A in every column.
// Missing is only a label for whoever reads the file: it's decided from the PDFs on every save and read back as blank.
// recheck: questions graded before something about them changed, until they're confirmed again. It's the _stale column:
// blank, a list like 'q2; q3', or 'true' for every question.
export interface Segment { present: boolean; points: Record<string, string>; recheck: string[] }
export interface CourseRow { class: string; student_id: string; name: string; orphaned: boolean; segments: Record<string, Segment> }
export interface AssignmentDef { questions: Question[]; key: KeyDoc }
export type Defs = Record<string, AssignmentDef>;
export interface CourseBook { order: string[]; defs: Defs; rows: CourseRow[] }
export interface ExtractedSegment { assignment: string; position: number; rows: { class: string; student_id: string; present: boolean; points: Record<string, string>; recheck?: string[]; stale?: boolean }[] } // stale: trash from before recheck was a list
export interface ExtractedRows { rows: { class: string; student_id: string; name: string; orphaned: boolean; segments: Record<string, Segment> }[] }

const MISSING = 'Missing', BETWEEN = '; ';
function assert(cond: unknown, msg: string): asserts cond { if (!cond) throw new Error(msg); }
export const hasPoints = (seg?: Segment): boolean => !!seg?.present && Object.values(seg.points).some(v => v !== '');
// How many of the assignment's questions have points.
export const gradedQuestions = (seg: Segment | undefined, questions: Question[]): number => seg?.present ? questions.filter(q => (seg.points[q.id] ?? '') !== '').length : 0;
export const pointsEarned = (seg: Segment, questions: Question[]): number => Math.round(questions.reduce((s, q) => s + (parsePoints(seg.points[q.id] ?? '') ?? 0), 0) * 100) / 100;
function findRow(book: CourseBook, className: string, student_id: string): CourseRow | undefined {
  return book.rows.find(r => r.class === className && r.student_id === student_id);
}
function assertNoDup(book: CourseBook) {
  const seen = new Set<string>();
  for (const r of book.rows) { const k = `${r.class}\0${r.student_id}`; assert(!seen.has(k), `Duplicate gradebook row: ${r.class}/${r.student_id}`); seen.add(k); }
}
// What the assignment is out of. Blank until every question has points.
function maxTotal(def: AssignmentDef): string {
  if (!def.questions.length || questionsWithoutPoints(def.questions, def.key.maxPoints).length) return '';
  return String(Math.round(def.questions.reduce((s, q) => s + def.key.maxPoints[q.id], 0) * 100) / 100);
}
function segmentTotals(seg: Segment, def: AssignmentDef): { total: string; percent: string } {
  const vals = def.questions.map(q => parsePoints(seg.points[q.id] ?? ''));
  if (!def.questions.length || vals.some(v => v === null)) return { total: '', percent: '' };
  const total = String(Math.round((vals as number[]).reduce((a, b) => a + b, 0) * 100) / 100);
  const max = Number(maxTotal(def));
  return { total, percent: max > 0 ? String(Math.round(Number(total) / max * 100 * 100) / 100) : '' };
}
const gradedIds = (seg: Segment, questions: Question[]) => questions.map(q => q.id).filter(id => (seg.points[id] ?? '') !== '');
// For a change that could affect any answer, like a new scan.
export function recheckAll(seg: Segment, questions: Question[]) { seg.recheck = gradedIds(seg, questions); }
function staleCell(seg: Segment, questions: Question[]): string {
  const ids = questions.map(q => q.id).filter(id => seg.recheck.includes(id));
  return ids.length === questions.length || ids.some(id => id.includes(BETWEEN)) ? (ids.length ? 'true' : '') : ids.join(BETWEEN); // an ID that can't be listed means rechecking them all
}
function readStale(cell: string, questions: Question[], where: string): string[] {
  const ids = questions.map(q => q.id); if (cell === 'true') return ids;
  const listed = cell === '' ? [] : cell.split(BETWEEN);
  assert(listed.every(id => ids.includes(id)), `Invalid stale value for ${where}: ${cell}`); return listed;
}
// The one place that decides column order; rows below are written in the same order.
const columnsFor = (a: string, def: AssignmentDef): string[] => [...def.questions.map(q => `q_${a}_${q.id}`), `${a}_total`, `${a}_max`, `${a}_percent`, `${a}_stale`];
const headerFor = (order: string[], defs: Defs): string[] => ['class', 'student_id', 'name', ...order.flatMap(a => columnsFor(a, defs[a]))];
export function emptyBook(): CourseBook { return { order: [], defs: {}, rows: [] }; }
export function expectedHeader(defs: Defs): string[] { return headerFor(Object.keys(defs), defs); }

export function parseCourseGradebook(text: string, defs: Defs): CourseBook {
  const parsed = parseCsv(text);
  assert(parsed.length > 0, 'Course gradebook is empty.');
  const header = parsed[0].map(h => h.trim());
  assert(header[0] === 'class' && header[1] === 'student_id' && header[2] === 'name', `Malformed course gradebook header: expected class,student_id,name first, got ${header.slice(0, 3).join(',')}`);
  const expected = expectedHeader(defs);
  // Header must be exactly the defs-derived columns (order-insensitive check via set, then require all present)
  // Older gradebooks have no _max columns. They're worked out from the key, so the next save adds them.
  const optional = new Set(Object.keys(defs).map(a => `${a}_max`)), allowed = new Set(expected);
  assert(new Set(header).size === header.length && header.every(c => allowed.has(c)) && expected.every(c => header.includes(c) || optional.has(c)), `Malformed course gradebook header: unknown or missing columns. Expected ${expected.join(',')}, got ${header.join(',')}`);
  const idx = (n: string) => header.indexOf(n);
  const book: CourseBook = { order: Object.keys(defs), defs, rows: [] };
  for (const r of parsed.slice(1)) {
    const cls = (r[idx('class')] ?? '').trim(), id = (r[idx('student_id')] ?? '').trim();
    assert(cls && id, 'Course gradebook row with blank class or student_id.');
    assert(r.length <= header.length, `Gradebook row for ${cls}/${id} has more cells than the header.`);
    assert(!findRow(book, cls, id), `Duplicate gradebook row: ${cls}/${id}`);
    const segments: Record<string, Segment> = {};
    for (const a of book.order) {
      const cols = columnsFor(a, book.defs[a]).filter(c => header.includes(c));
      const vals = cols.map(c => r[idx(c)] ?? '');
      const na = vals.every(v => v === 'N/A');
      assert(na || vals.every(v => v !== 'N/A'), `Mixed N/A segment for ${cls}/${id} assignment ${a}`);
      if (na) { segments[a] = { present: false, points: {}, recheck: [] }; continue; }
      const points: Record<string, string> = {};
      for (const q of book.defs[a].questions) { const cell = r[idx(`q_${a}_${q.id}`)] ?? '', v = cell === MISSING ? '' : cell; assert(v === '' || parsePoints(v) !== null, `Invalid points for ${cls}/${id} ${a} q_${q.id}: ${v}`); points[q.id] = v; }
      segments[a] = { present: true, points, recheck: readStale((r[idx(`${a}_stale`)] ?? '').trim(), book.defs[a].questions, `${cls}/${id} ${a}`) };
    }
    book.rows.push({ class: cls, student_id: id, name: r[idx('name')] ?? '', orphaned: false, segments });
  }
  return book;
}

export function serializeCourseGradebook(book: CourseBook, defs: Defs, handedIn: (className: string, student_id: string, assignment: string) => boolean): string {
  assertNoDup(book);
  const b: CourseBook = { order: book.order, defs, rows: book.rows };
  const rows: (string | number)[][] = [headerFor(b.order, defs)];
  for (const r of b.rows) {
    const out: (string | number)[] = [r.class, r.student_id, r.name];
    for (const a of b.order) {
      const seg = r.segments[a];
      if (!seg || !seg.present) { for (const q of b.defs[a].questions) out.push('N/A'); out.push('N/A', 'N/A', 'N/A', 'N/A'); }
      else if (!hasPoints(seg) && !handedIn(r.class, r.student_id, a)) { for (const q of b.defs[a].questions) out.push(MISSING); out.push(MISSING, maxTotal(b.defs[a]), MISSING, ''); }
      else { for (const q of b.defs[a].questions) out.push(seg.points[q.id] ?? ''); const t = segmentTotals(seg, b.defs[a]); out.push(t.total, maxTotal(b.defs[a]), t.percent, staleCell(seg, b.defs[a].questions)); }
    }
    rows.push(out);
  }
  return toCsv(rows);
}

export function addAssignment(book: CourseBook, assignment: string, questions: Question[], key: KeyDoc): CourseBook {
  assert(!book.order.includes(assignment), `Assignment already exists in gradebook: ${assignment}`);
  book.order.push(assignment); book.defs[assignment] = { questions, key };
  for (const r of book.rows) r.segments[assignment] = { present: false, points: {}, recheck: [] };
  return book;
}
export function linkClass(book: CourseBook, assignment: string, className: string, entries: ManifestEntry[]): CourseBook {
  assert(book.order.includes(assignment), `Unknown assignment: ${assignment}`);
  for (const e of entries) {
    let row = findRow(book, className, e.student_id);
    if (!row) { row = { class: className, student_id: e.student_id, name: e.name, orphaned: false, segments: {} }; for (const a of book.order) row.segments[a] = { present: false, points: {}, recheck: [] }; book.rows.push(row); }
    else row.name = e.name;
    if (!row.segments[assignment]) row.segments[assignment] = { present: true, points: {}, recheck: [] };
    else if (!row.segments[assignment].present) row.segments[assignment] = { present: true, points: {}, recheck: [] };
    else assert(Object.values(row.segments[assignment].points).every(v => v === ''), `Class ${className} already linked to ${assignment}`);
  }
  assertNoDup(book); return book;
}
export function upsertGrade(book: CourseBook, className: string, student_id: string, assignment: string, points: Record<string, string>, questions: Question[], key: KeyDoc, opts: { allowOverride?: boolean; confirmed?: string } = {}): CourseBook {
  const row = findRow(book, className, student_id); assert(row, `No gradebook row for ${className}/${student_id}`);
  const def = book.defs[assignment]; assert(def, `Unknown assignment: ${assignment}`);
  assert(JSON.stringify(def.questions.map(q => q.id)) === JSON.stringify(questions.map(q => q.id)), `Question set mismatch for ${assignment}`);
  let seg = row.segments[assignment];
  if (!seg || !seg.present) {
    assert(opts.allowOverride, `Cannot grade N/A segment for ${className}/${student_id} assignment ${assignment} without allowOverride`);
    seg = { present: true, points: {}, recheck: [] }; row.segments[assignment] = seg;
  }
  for (const [qid, v] of Object.entries(points)) { assert(questions.some(q => q.id === qid), `Unknown question ${qid} for ${assignment}`); assert(v === '' || parsePoints(v) !== null, `Invalid points for ${qid}: ${v}`); seg.points[qid] = v === '' ? '' : String(parsePoints(v)); }
  if (opts.confirmed) seg.recheck = seg.recheck.filter(id => id !== opts.confirmed);
  return book;
}
// Which linked assignments new students get. Someone who joins after grading started doesn't owe that work (N/A); before that, everyone does.
// When nobody in the class has it, the class was linked before its list was imported, so the whole class gets it.
function giveLinked(book: CourseBook, className: string, created: CourseRow[], linked: string[]) {
  const rows = book.rows.filter(r => r.class === className && !r.orphaned);
  for (const a of linked) {
    const nobody = !rows.some(r => !created.includes(r) && r.segments[a]?.present), started = rows.some(r => hasPoints(r.segments[a]));
    for (const r of nobody ? rows : started ? [] : created) if (!r.segments[a]?.present) r.segments[a] = { present: true, points: {}, recheck: [] };
  }
}
// Makes the gradebook agree with a class list: everyone listed has a row under their current name, or their grades would have nowhere to go.
// They can disagree when a save was interrupted, or when a list was changed outside the app.
export function syncClass(book: CourseBook, className: string, entries: ManifestEntry[], linked: string[]): CourseBook {
  const created = entries.filter((e, i) => !findRow(book, className, e.student_id) && entries.findIndex(x => x.student_id === e.student_id) === i).map((e): CourseRow => ({ class: className, student_id: e.student_id, name: e.name, orphaned: false, segments: Object.fromEntries(book.order.map(a => [a, { present: false, points: {}, recheck: [] }])) }));
  book.rows.push(...created); const listed = new Map(entries.map(e => [e.student_id, e.name]));
  for (const r of book.rows) if (r.class === className) { r.orphaned = !listed.has(r.student_id); r.name = listed.get(r.student_id) ?? r.name; }
  giveLinked(book, className, created, linked); return book;
}
export function applyManifestReplace(book: CourseBook, className: string, oldEntries: ManifestEntry[], newEntries: ManifestEntry[], linked: string[] = []): { book: CourseBook; added: ManifestEntry[]; removed: ManifestEntry[]; renamed: { student_id: string; oldName: string; newName: string }[] } {
  const deduped: ManifestEntry[] = []; const seen = new Set<string>();
  for (const e of newEntries) if (!seen.has(e.student_id)) { seen.add(e.student_id); deduped.push(e); }
  const oldById = new Map(oldEntries.map(e => [e.student_id, e])); const newById = new Map(deduped.map(e => [e.student_id, e]));
  const added = deduped.filter(e => !oldById.has(e.student_id));
  const removed = oldEntries.filter(e => !newById.has(e.student_id));
  const created: CourseRow[] = [];
  const renamed = deduped.filter(e => oldById.has(e.student_id) && oldById.get(e.student_id)!.name !== e.name).map(e => ({ student_id: e.student_id, oldName: oldById.get(e.student_id)!.name, newName: e.name }));
  for (const e of deduped) {
    let row = findRow(book, className, e.student_id);
    if (!row) { row = { class: className, student_id: e.student_id, name: e.name, orphaned: false, segments: {} }; for (const a of book.order) row.segments[a] = { present: false, points: {}, recheck: [] }; book.rows.push(row); created.push(row); }
    row.name = e.name; row.orphaned = false;
  }
  for (const r of book.rows.filter(r => r.class === className)) r.orphaned = !newById.has(r.student_id);
  giveLinked(book, className, created, linked);
  assertNoDup(book);
  return { book, added, removed, renamed };
}
// A different key PDF could change any answer, so everyone graded needs a recheck.
export function flagGraded(book: CourseBook, assignment: string): boolean {
  assert(book.order.includes(assignment), `Unknown assignment: ${assignment}`);
  const graded = book.rows.filter(r => hasPoints(r.segments[assignment])); for (const r of graded) recheckAll(r.segments[assignment], book.defs[assignment].questions);
  return graded.length > 0;
}
// For key changes that don't affect the grades, like a tidier crop: accepts every point as it stands.
export function confirmAllRechecks(book: CourseBook, assignment: string): CourseBook {
  assert(book.order.includes(assignment), `Unknown assignment: ${assignment}`);
  for (const r of book.rows) if (r.segments[assignment]) r.segments[assignment].recheck = [];
  return book;
}
// What would be erased by switching to these questions: only points on questions that are gone.
export function pointsLost(book: CourseBook, assignment: string, questions: Question[]): { ids: string[]; students: number } {
  const def = book.defs[assignment]; assert(def, `Unknown assignment: ${assignment}`);
  const kept = new Set(questions.map(q => q.id)), given = (r: CourseRow, id: string) => (r.segments[assignment]?.points[id] ?? '') !== '';
  const ids = def.questions.map(q => q.id).filter(id => !kept.has(id) && book.rows.some(r => given(r, id)));
  return { ids, students: book.rows.filter(r => ids.some(id => given(r, id))).length };
}
// Switches to a new version of the key. Points stay on every question that still exists. A question whose box or max
// points changed needs a recheck for students with points on it; no other question does. New questions start ungraded.
export function applyKey(book: CourseBook, assignment: string, questions: Question[], key: KeyDoc): CourseBook {
  const def = book.defs[assignment]; assert(def, `Unknown assignment: ${assignment}`);
  const old = new Map(def.questions.map(q => [q.id, q])), kept = new Set(questions.map(q => q.id));
  const changed = questions.filter(q => old.has(q.id) && (JSON.stringify(old.get(q.id)) !== JSON.stringify(q) || def.key.maxPoints[q.id] !== key.maxPoints[q.id]));
  for (const r of book.rows) {
    const seg = r.segments[assignment]; if (!seg?.present) continue;
    for (const id of Object.keys(seg.points)) if (!kept.has(id)) delete seg.points[id];
    const again = new Set([...seg.recheck, ...changed.map(q => q.id)]); seg.recheck = gradedIds(seg, questions).filter(id => again.has(id));
  }
  return recomputeAssignment(book, assignment, questions, key);
}
export function recomputeAssignment(book: CourseBook, assignment: string, questions: Question[], key: KeyDoc): CourseBook {
  assert(book.order.includes(assignment), `Unknown assignment: ${assignment}`);
  book.defs[assignment] = { questions, key }; return book;
}
export function renameAssignment(book: CourseBook, from: string, to: string): CourseBook {
  const position = book.order.indexOf(from); assert(position >= 0, `Unknown assignment: ${from}`);
  assert(!book.order.includes(to), `Assignment already exists in gradebook: ${to}`);
  book.order[position] = to; book.defs[to] = book.defs[from]; delete book.defs[from];
  for (const r of book.rows) if (r.segments[from]) { r.segments[to] = r.segments[from]; delete r.segments[from]; }
  return book;
}
export function removeAssignment(book: CourseBook, assignment: string): { book: CourseBook; segment: ExtractedSegment } {
  const position = book.order.indexOf(assignment); assert(position >= 0, `Unknown assignment: ${assignment}`);
  const segment: ExtractedSegment = { assignment, position, rows: book.rows.map(r => ({ class: r.class, student_id: r.student_id, present: !!r.segments[assignment]?.present, points: { ...(r.segments[assignment]?.points ?? {}) }, recheck: [...(r.segments[assignment]?.recheck ?? [])] })) };
  book.order.splice(position, 1); delete book.defs[assignment];
  for (const r of book.rows) delete r.segments[assignment];
  return { book, segment };
}
// Trash saved before recheck was a list only says whether the student was stale.
function withRecheck(old: { present: boolean; points: Record<string, string>; recheck?: string[]; stale?: boolean }, questions: Question[]): Segment {
  const seg: Segment = { present: old.present, points: old.points, recheck: old.recheck ?? [] };
  if (!old.recheck && old.stale) recheckAll(seg, questions); return seg;
}
export function restoreAssignment(book: CourseBook, segment: ExtractedSegment): CourseBook {
  assert(!book.order.includes(segment.assignment), `Restore collision: assignment already exists: ${segment.assignment}`);
  // The segment has no questions/key, so the caller sets book.defs first.
  assert(book.defs[segment.assignment], `Cannot restore segment without assignment definition: ${segment.assignment}`);
  book.order.splice(Math.min(segment.position, book.order.length), 0, segment.assignment);
  for (const sr of segment.rows) { const row = findRow(book, sr.class, sr.student_id); if (row) row.segments[segment.assignment] = withRecheck({ present: sr.present, points: sr.points, recheck: sr.recheck, stale: sr.stale }, book.defs[segment.assignment].questions); }
  return book;
}
export function extractClassRows(book: CourseBook, className: string): { book: CourseBook; rows: ExtractedRows['rows'] } {
  const rows = book.rows.filter(r => r.class === className).map(r => ({ class: r.class, student_id: r.student_id, name: r.name, orphaned: r.orphaned, segments: JSON.parse(JSON.stringify(r.segments)) as Record<string, Segment> }));
  book.rows = book.rows.filter(r => r.class !== className);
  return { book, rows };
}
export function restoreClassRows(book: CourseBook, rows: ExtractedRows['rows']): CourseBook {
  for (const r of rows) assert(!findRow(book, r.class, r.student_id), `Restore collision: gradebook row already exists: ${r.class}/${r.student_id}`);
  book.rows.push(...rows.map(r => ({ ...r, segments: Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(r.segments)) as Record<string, Segment>).map(([a, seg]) => [a, withRecheck(seg, book.defs[a]?.questions ?? [])])) })));
  assertNoDup(book); return book;
}

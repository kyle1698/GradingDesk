import { parseCsv, toCsv } from './csv';
import { parsePoints } from './gradebook';
import { inOrder, questionsWithoutPoints } from './regions';
import type { KeyDoc, ManifestEntry, Question } from './types';

// The course's gradebook.csv: what happened, and nothing about how it counts (that's gradebook_rules.json).
// It's the only record of the assignments' questions, their max points, and everyone's points; key.json only adds the boxes.
// One row per (class, student_id). Columns per assignment, with the max points in the titles once they're set:
// q_<assignment>_<question>_<max>pts..., <assignment>_total_<max>pts, _percent, _submitted, _late, _stale.
// submitted: yes, no, or N/A when the student was never given it. late: yes or blank, set by the teacher whether or not anything is in yet.
// total and percent are for whoever reads the file; they're worked out again on every save.
// recheck: questions graded before something about them changed, until they're confirmed again. It's the _stale column:
// blank, a list like 'q2; q3', or 'true' for every question.
export interface Segment { present: boolean; points: Record<string, string>; recheck: string[]; submitted: boolean; late: boolean } // present: false is N/A
export interface CourseRow { class: string; student_id: string; name: string; orphaned: boolean; segments: Record<string, Segment> }
export interface AssignmentDef { questions: Question[]; key: KeyDoc }
export type Defs = Record<string, AssignmentDef>;
export interface CourseBook { order: string[]; defs: Defs; rows: CourseRow[] }
export interface ExtractedSegment { assignment: string; position: number; def: AssignmentDef; rows: { class: string; student_id: string; segment: Segment }[] }
export type ExtractedRows = CourseRow[];

const BETWEEN = '; ', NA = 'N/A';
const notGiven = (): Segment => ({ present: false, points: {}, recheck: [], submitted: false, late: false });
const given = (): Segment => ({ ...notGiven(), present: true });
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
  const ids = questions.map(q => q.id); if (cell.toLowerCase() === 'true') return ids; // spreadsheets turn it into TRUE
  const listed = cell === '' ? [] : cell.split(BETWEEN);
  assert(listed.every(id => ids.includes(id)), `Invalid stale value for ${where}: ${cell}`); return listed;
}
const pts = (max: number | string | undefined) => max === undefined || max === '' ? '' : `_${max}pts`;
// The one place that decides column order; rows below are written in the same order.
const questionColumns = (a: string, def: AssignmentDef): string[] => def.questions.map(q => `q_${a}_${q.id}${pts(def.key.maxPoints[q.id])}`);
const columnsFor = (a: string, def: AssignmentDef): string[] => [...questionColumns(a, def), `${a}_total${pts(maxTotal(def))}`, `${a}_percent`, `${a}_submitted`, `${a}_late`, `${a}_stale`];
const headerFor = (order: string[], defs: Defs): string[] => ['class', 'student_id', 'name', ...order.flatMap(a => columnsFor(a, defs[a]))];
export function emptyBook(): CourseBook { return { order: [], defs: {}, rows: [] }; }

// Reads the assignments, their questions and the max points back out of the column titles. Columns may be in any order.
function readHeader(header: string[]): { order: string[]; defs: Defs } {
  assert(['class', 'student_id', 'name'].every((c, i) => header[i] === c), `the first columns must be class, student_id and name, not ${header.slice(0, 3).join(', ')}.`);
  assert(new Set(header).size === header.length, 'two columns have the same title.');
  const left = new Set(header.slice(3)), order = header.slice(3).filter(h => h.endsWith('_submitted')).map(h => h.slice(0, -'_submitted'.length)), defs: Defs = {};
  for (const a of order) {
    const total = [...left].find(h => h.startsWith(`${a}_total`) && /^(_[\d.]+pts)?$/.test(h.slice(`${a}_total`.length)));
    for (const c of [total ?? `${a}_total`, `${a}_percent`, `${a}_submitted`, `${a}_late`, `${a}_stale`]) assert(left.delete(c), `the column ${c} is missing.`);
    defs[a] = { questions: [], key: { maxPoints: {} } };
  }
  const unknown: string[] = [], longestFirst = [...order].sort((x, y) => y.length - x.length); // so a question of 'unit_1' isn't taken for one of 'unit'
  for (const column of left) {
    const a = longestFirst.find(x => column.startsWith(`q_${x}_`)); if (a === undefined) { unknown.push(column); continue; }
    const [, id, max] = /^(.+?)(?:_(\d+(?:\.\d+)?)pts)?$/.exec(column.slice(`q_${a}_`.length)) ?? []; assert(id, `the column ${column} has no question.`);
    assert(!defs[a].questions.some(q => q.id === id), `question ${id} of ${a} has two columns.`);
    defs[a].questions.push({ id }); if (max !== undefined) defs[a].key.maxPoints[id] = Number(max);
  }
  assert(!unknown.length, `it has columns this version doesn't know: ${unknown.join(', ')}. It may be from a newer version of GradingDesk.`);
  for (const a of order) defs[a].questions = inOrder(defs[a].questions);
  return { order, defs };
}
// Made by 0.2 or earlier, which had max points in key.json and no _submitted column.
export function isOldGradebook(text: string): boolean {
  const header = parseCsv(text)[0] ?? []; return header.some(h => h.endsWith('_stale')) && !header.some(h => h.endsWith('_submitted'));
}
// The questions come back without boxes; the caller adds those from key.json.
export function parseCourseGradebook(text: string): CourseBook {
  const parsed = parseCsv(text); assert(parsed.length > 0, 'the gradebook is empty.');
  const header = parsed[0].map(h => h.trim()), { order, defs } = readHeader(header), at = new Map(header.map((h, i) => [h, i]));
  const book: CourseBook = { order, defs, rows: [] }, seen = new Set<string>();
  const columns = Object.fromEntries(order.map(a => [a, questionColumns(a, defs[a])]));
  for (const r of parsed.slice(1)) {
    const cell = (column: string): string => { const i = at.get(column); assert(i !== undefined, `the column ${column} is missing.`); return (r[i] ?? '').trim(); };
    const cls = cell('class'), id = cell('student_id'), row = JSON.stringify([cls, id]);
    assert(cls && id, 'a row has no class or student_id.'); assert(r.length <= header.length, `the row for ${cls}/${id} has more cells than there are columns.`);
    assert(!seen.has(row), `Duplicate gradebook row: ${cls}/${id}`); seen.add(row);
    const segments: Record<string, Segment> = {};
    for (const a of order) {
      const where = `${cls}/${id} ${a}`, submitted = cell(`${a}_submitted`), late = cell(`${a}_late`).toLowerCase(), points: Record<string, string> = {};
      defs[a].questions.forEach((q, i) => { const v = cell(columns[a][i]); assert(v === '' || parsePoints(v) !== null, `Invalid points for ${where} ${q.id}: ${v}`); points[q.id] = v; });
      assert(['yes', 'no', 'n/a'].includes(submitted.toLowerCase()), `Invalid submitted value for ${where}: '${submitted}'. Use yes, no or N/A.`);
      assert(late === '' || late === 'yes', `Invalid late value for ${where}: '${late}'. Use yes, or leave it blank.`);
      if (submitted.toUpperCase() === NA) { assert(Object.values(points).every(v => v === '') && !late, `${where} is N/A but has points or is late.`); segments[a] = notGiven(); continue; }
      segments[a] = { present: true, points, recheck: readStale(cell(`${a}_stale`), defs[a].questions, where), submitted: submitted.toLowerCase() === 'yes', late: late === 'yes' };
    }
    book.rows.push({ class: cls, student_id: id, name: r[at.get('name')!] ?? '', orphaned: false, segments });
  }
  return book;
}

export function serializeCourseGradebook(book: CourseBook): string {
  assertNoDup(book);
  const header = headerFor(book.order, book.defs), back = readHeader(header);
  // Names like 'hw' with a question 'x_q1' next to an assignment 'hw_x' can't be told apart in a title, so refuse them instead of mixing up points.
  const names = (order: string[], defs: Defs) => JSON.stringify(order.map(a => [a, inOrder(defs[a].questions).map(q => [q.id, defs[a].key.maxPoints[q.id] ?? null])]));
  assert(names(back.order, back.defs) === names(book.order, book.defs), "These assignment and question names can't be told apart in the gradebook's column titles. Rename the assignment.");
  return toCsv([header, ...book.rows.map(r => [r.class, r.student_id, r.name, ...book.order.flatMap(a => {
    const seg = r.segments[a], def = book.defs[a];
    if (!seg?.present) return [...def.questions.map(() => ''), '', '', NA, '', ''];
    const { total, percent } = segmentTotals(seg, def);
    return [...def.questions.map(q => seg.points[q.id] ?? ''), total, percent, seg.submitted ? 'yes' : 'no', seg.late ? 'yes' : '', staleCell(seg, def.questions)];
  })])]);
}
// Updates who turned something in: anyone with a PDF or with points. Turning in work that was N/A makes it theirs, so it can be graded.
export function markSubmitted(book: CourseBook, hasPdf: (className: string, student_id: string, assignment: string) => boolean): CourseBook {
  for (const r of book.rows) for (const a of book.order) {
    const pdf = hasPdf(r.class, r.student_id, a); if (pdf && !r.segments[a]?.present) r.segments[a] = given();
    const seg = r.segments[a]; if (seg?.present) seg.submitted = pdf || hasPoints(seg);
  }
  return book;
}
export const isMissing = (seg?: Segment): boolean => !!seg?.present && !seg.submitted;
export function setLate(book: CourseBook, assignment: string, className: string, student_id: string, late: boolean): CourseBook {
  const seg = findRow(book, className, student_id)?.segments[assignment]; assert(seg?.present, `${student_id} wasn't given ${assignment}.`);
  seg.late = late; return book;
}
// Marks everyone who hasn't turned anything in, or undoes it. Work that's already in keeps its flag. Students who left the class don't count.
export function setMissingLate(book: CourseBook, assignment: string, late: boolean): number {
  assert(book.order.includes(assignment), `Unknown assignment: ${assignment}`);
  const rows = book.rows.filter(r => !r.orphaned && isMissing(r.segments[assignment]) && r.segments[assignment].late !== late);
  for (const r of rows) r.segments[assignment].late = late; return rows.length;
}

export function addAssignment(book: CourseBook, assignment: string, questions: Question[], key: KeyDoc): CourseBook {
  assert(!book.order.includes(assignment), `Assignment already exists in gradebook: ${assignment}`);
  book.order.push(assignment); book.defs[assignment] = { questions, key };
  for (const r of book.rows) r.segments[assignment] = notGiven();
  return book;
}
export function linkClass(book: CourseBook, assignment: string, className: string, entries: ManifestEntry[]): CourseBook {
  assert(book.order.includes(assignment), `Unknown assignment: ${assignment}`);
  for (const e of entries) {
    let row = findRow(book, className, e.student_id);
    if (!row) { row = { class: className, student_id: e.student_id, name: e.name, orphaned: false, segments: {} }; for (const a of book.order) row.segments[a] = notGiven(); book.rows.push(row); }
    else row.name = e.name;
    if (!row.segments[assignment]) row.segments[assignment] = given();
    else if (!row.segments[assignment].present) row.segments[assignment] = given();
    else assert(Object.values(row.segments[assignment].points).every(v => v === ''), `Class ${className} already linked to ${assignment}`);
  }
  assertNoDup(book); return book;
}
export function upsertGrade(book: CourseBook, className: string, student_id: string, assignment: string, points: Record<string, string>, questions: Question[], key: KeyDoc, opts: { confirmed?: string } = {}): CourseBook {
  const row = findRow(book, className, student_id); assert(row, `No gradebook row for ${className}/${student_id}`);
  const def = book.defs[assignment]; assert(def, `Unknown assignment: ${assignment}`);
  assert(JSON.stringify(def.questions.map(q => q.id)) === JSON.stringify(questions.map(q => q.id)), `Question set mismatch for ${assignment}`);
  const seg = row.segments[assignment]; assert(seg?.present, `${className}/${student_id} wasn't given ${assignment}, so it can't be graded.`);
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
    for (const r of nobody ? rows : started ? [] : created) if (!r.segments[a]?.present) r.segments[a] = given();
  }
}
// Makes the gradebook agree with a class list: everyone listed has a row under their current name, or their grades would have nowhere to go.
// They can disagree when a save was interrupted, or when a list was changed outside the app.
export function syncClass(book: CourseBook, className: string, entries: ManifestEntry[], linked: string[]): CourseBook {
  const created = entries.filter((e, i) => !findRow(book, className, e.student_id) && entries.findIndex(x => x.student_id === e.student_id) === i).map((e): CourseRow => ({ class: className, student_id: e.student_id, name: e.name, orphaned: false, segments: Object.fromEntries(book.order.map(a => [a, notGiven()])) }));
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
    if (!row) { row = { class: className, student_id: e.student_id, name: e.name, orphaned: false, segments: {} }; for (const a of book.order) row.segments[a] = notGiven(); book.rows.push(row); created.push(row); }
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
  const segment: ExtractedSegment = { assignment, position, def: book.defs[assignment], rows: book.rows.map(r => ({ class: r.class, student_id: r.student_id, segment: structuredClone(r.segments[assignment] ?? notGiven()) })) };
  book.order.splice(position, 1); delete book.defs[assignment];
  for (const r of book.rows) delete r.segments[assignment];
  return { book, segment };
}
export function restoreAssignment(book: CourseBook, segment: ExtractedSegment): CourseBook {
  assert(!book.order.includes(segment.assignment), `Restore collision: assignment already exists: ${segment.assignment}`);
  book.defs[segment.assignment] = segment.def; book.order.splice(Math.min(segment.position, book.order.length), 0, segment.assignment);
  const old = new Map(segment.rows.map(r => [JSON.stringify([r.class, r.student_id]), r.segment]));
  for (const r of book.rows) r.segments[segment.assignment] = structuredClone(old.get(JSON.stringify([r.class, r.student_id])) ?? notGiven());
  return book;
}
export function extractClassRows(book: CourseBook, className: string): { book: CourseBook; rows: ExtractedRows } {
  const rows = structuredClone(book.rows.filter(r => r.class === className));
  book.rows = book.rows.filter(r => r.class !== className);
  return { book, rows };
}
export function restoreClassRows(book: CourseBook, rows: ExtractedRows): CourseBook {
  for (const r of rows) assert(!findRow(book, r.class, r.student_id), `Restore collision: gradebook row already exists: ${r.class}/${r.student_id}`);
  book.rows.push(...structuredClone(rows)); assertNoDup(book); return book;
}

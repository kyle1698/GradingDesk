import { describe, it, expect } from 'vitest';
import { parseCsv, toCsv } from '../src/core/csv';
import { parseManifest, matchPdfs, sharedIds } from '../src/core/manifest';
import { validateName } from '../src/core/names';
import { adjustRegion, freshQuestions, missingKeyQuestions, questionsWithoutBox, validateRegion } from '../src/core/regions';
import { parsePoints } from '../src/core/gradebook';
import { describeSave, editedIds } from '../src/core/edits';
import { usableWindowState } from '../src/core/windowState';
import { planSubmissions } from '../src/core/submissions';
import type { Question, KeyDoc } from '../src/core/types';

const qs: Question[] = [{ id: 'q1', page: 1, region: { x: 0, y: 0, width: .5, height: .5 } }, { id: 'q2', page: 1, region: { x: .5, y: 0, width: .5, height: .5 } }];
const key: KeyDoc = { maxPoints: { q1: 10, q2: 10 } };

describe('csv/manifest', () => {
  it('finds students in more than one class, ignoring case', () => {
    const cls = (name: string, ...ids: string[]) => ({ name, entries: ids.map(student_id => ({ student_id, name: 'x' })) });
    expect(sharedIds([cls('A', '01', 'b2'), cls('B', '1', '03')])).toEqual([]); // 01 and 1 are different IDs
    expect(sharedIds([cls('A', '01', 'b2', '04'), cls('B', '01', 'B2'), cls('C', '04')])).toEqual([{ classes: ['A', 'B'], ids: ['01', 'b2'] }, { classes: ['A', 'C'], ids: ['04'] }]);
  });
  it('tolerates BOM/CRLF/quoted commas, preserves leading zeros', () => {
    const { entries, issues } = parseManifest('\ufeffstudent_id,name\r\n"00123","Doe, Jane"\r\n\r\n');
    expect(entries).toEqual([{ student_id: '00123', name: 'Doe, Jane' }]); expect(issues).toEqual([]);
  });
  it('flags duplicate ids and blank names', () => {
    const { issues } = parseManifest('student_id,name\n1,A\n1,\n');
    expect(issues.map(i => i.kind)).toContain('duplicate-id'); expect(issues.map(i => i.kind)).toContain('blank-name');
  });
  it('matches case-insensitively, flags unmatched and missing', () => {
    const { matched, issues } = matchPdfs([{ student_id: '00123', name: 'A' }, { student_id: '9', name: 'B' }], ['00123.PDF', 'zzz.pdf', '.hidden.pdf', 'notes.txt']);
    expect(matched).toHaveLength(1); expect(issues.map(i => i.kind)).toContain('unmatched-pdf'); expect(issues.map(i => i.kind)).toContain('missing-student');
  });
  it('output always quotes', () => { expect(toCsv([['a,b', 'c']])).toBe('"a,b","c"\r\n'); });
});
describe('names/regions', () => {
  it('rejects separators and reserved names', () => { expect(validateName('a/b')).not.toBeNull(); expect(validateName('CON')).not.toBeNull(); expect(validateName('.trash')).not.toBeNull(); expect(validateName('classA')).toBeNull(); });
  it('region validation', () => { expect(validateRegion({ x: 0, y: 0, width: 0, height: .5 })).not.toBeNull(); });
  it('missing key pages', () => { expect(missingKeyQuestions([{ id: 'q2', page: 2, region: { x: 0, y: 0, width: .5, height: .5 } }], 1)).toHaveLength(1); });
});
describe('gradebook', () => {
  it('points: decimals and above-max ok, negatives/comma rejected', () => { expect(parsePoints('7.5')).toBe(7.5); expect(parsePoints('.5')).toBe(0.5); expect(parsePoints('0.5')).toBe(0.5); expect(parsePoints('7.')).toBe(7); expect(parsePoints('.')).toBeNull(); expect(parsePoints('1.2.3')).toBeNull(); expect(parsePoints('12')).toBe(12); expect(parsePoints('-1')).toBeNull(); expect(parsePoints('7,5')).toBeNull(); expect(parsePoints('')).toBeNull(); });
});
import { trashPath, updateRecents, pruneRecents, classRenameTargets, findCollisions } from '../src/core/workspace';
describe('workspace', () => {
  it('trash path under .trash with timestamp', () => { expect(trashPath('/ws/', 'Math', '2026-01-01T00:00:00.000Z')).toBe('/ws/.trash/2026-01-01T00-00-00-000Z-Math'); });
  it('recents dedupe, cap 5, prune missing', () => { expect(updateRecents(['a','b'], 'A')).toEqual(['A','b']); expect(updateRecents(['1','2','3','4','5'], '6')).toHaveLength(5); expect(pruneRecents(['a','b'], p => p === 'a')).toEqual(['a']); });
  it('class rename targets manifest + folders, collisions detected', () => { const t = classRenameTargets(['hw1','hw2'], 'A', 'B'); expect(t).toHaveLength(3); expect(findCollisions(t, new Set(['assignments/hw1/B']))).toEqual(['assignments/hw1/B']); });
});
import { parseCourseGradebook, serializeCourseGradebook, addAssignment, linkClass, upsertGrade, applyManifestReplace, applyKey, pointsLost, recomputeAssignment, renameAssignment, removeAssignment, restoreAssignment, extractClassRows, restoreClassRows, emptyBook, gradedQuestions, markSubmitted, setLate, markMissingLate, clearLate, flagGraded, confirmAllRechecks, syncClass } from '../src/core/courseGradebook';
import { applyLateEntry, trackLate } from '../src/core/lateHistory';
describe('courseGradebook', () => {
  it('add/link/upsert, N/A vs blank', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, key);
    linkClass(b, 'hw1', 'A', [{ student_id: '001', name: 'Ann' }]);
    upsertGrade(b, 'A', '001', 'hw1', { q1: '5', q2: '10' }, qs, key);
    const csv = serializeCourseGradebook(b);
    expect(parseCourseGradebook(csv).rows[0].segments.hw1.points.q1).toBe('5');
    expect(() => upsertGrade(b, 'A', '999', 'hw1', {}, qs, key)).toThrow(/No gradebook row/);
    const b2 = emptyBook(); addAssignment(b2, 'hw1', qs, key); addAssignment(b2, 'hw2', qs, key);
    linkClass(b2, 'hw1', 'A', [{ student_id: '1', name: 'A' }]);
    expect(serializeCourseGradebook(b2)).toContain('N/A');
  });
  it('manifest replace: new N/A, dropped orphaned, rename', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, key); linkClass(b, 'hw1', 'A', [{ student_id: '1', name: 'Old' }, { student_id: '2', name: 'Drop' }]);
    const r = applyManifestReplace(b, 'A', [{ student_id: '1', name: 'Old' }, { student_id: '2', name: 'Drop' }], [{ student_id: '1', name: 'New' }, { student_id: '3', name: 'Add' }]);
    expect(r.added).toHaveLength(1); expect(r.removed).toHaveLength(1); expect(r.renamed).toHaveLength(1);
    expect(r.book.rows.find(x => x.student_id === '2')!.orphaned).toBe(true);
    expect(r.book.rows.find(x => x.student_id === '3')!.segments.hw1.present).toBe(false);
  });
  it('partly graded has no total; percent may exceed 100; max 0 has no percent', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, key); linkClass(b, 'hw1', 'A', [{ student_id: '1', name: 'A' }]);
    const row = () => { const [h, r] = parseCsv(serializeCourseGradebook(b)); return ['hw1_total', 'hw1_percent'].map(c => r[h.findIndex(x => x.startsWith(c))]); };
    upsertGrade(b, 'A', '1', 'hw1', { q1: '12' }, qs, key); expect(row()).toEqual(['', '']);
    upsertGrade(b, 'A', '1', 'hw1', { q2: '10' }, qs, key); expect(row()).toEqual(['22', '110']);
    recomputeAssignment(b, 'hw1', qs, { maxPoints: { q1: 0, q2: 0 } }); expect(row()).toEqual(['22', '']);
    recomputeAssignment(b, 'hw1', qs, { maxPoints: { q1: 10 } }); expect(row()).toEqual(['22', '']); // not 220%
  });
  it('key recompute', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, key); linkClass(b, 'hw1', 'A', [{ student_id: '1', name: 'A' }]);
    upsertGrade(b, 'A', '1', 'hw1', { q1: '5', q2: '5' }, qs, key);
    upsertGrade(b, 'A', '1', 'hw1', { q1: '5', q2: '5' }, qs, key);
    recomputeAssignment(b, 'hw1', qs, { maxPoints: { q1: 5, q2: 5 } });
    expect(serializeCourseGradebook(b)).toContain('"100"');
  });
  it('segment and row extract + restore, collision', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, key); linkClass(b, 'hw1', 'A', [{ student_id: '1', name: 'A' }]);
    upsertGrade(b, 'A', '1', 'hw1', { q1: '7' }, qs, key);
    const { book: b2, segment } = removeAssignment(b, 'hw1');
    expect(b2.order).toEqual([]);
    restoreAssignment(b2, JSON.parse(JSON.stringify(segment))); expect(b2.defs.hw1).toEqual({ questions: qs, key }); // the trash keeps it as JSON
    expect(b2.rows[0].segments.hw1.points.q1).toBe('7');
    expect(() => restoreAssignment(b2, segment)).toThrow(/collision/);
    const { book: b3, rows } = extractClassRows(b2, 'A'); expect(b3.rows).toEqual([]);
    restoreClassRows(b3, rows); expect(b3.rows).toHaveLength(1);
    expect(() => restoreClassRows(b3, rows)).toThrow(/collision/);
  });
  it('the column titles hold the questions and max points, in any order', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, { maxPoints: { q1: 10, q2: 7.5 } }); addAssignment(b, 'new', [], { maxPoints: {} }); addAssignment(b, 'half', qs, { maxPoints: { q1: 10 } });
    linkClass(b, 'hw1', 'A', [{ student_id: '1', name: 'Ann' }]); upsertGrade(b, 'A', '1', 'hw1', { q1: '5' }, qs, b.defs.hw1.key); const rows = parseCsv(serializeCourseGradebook(b));
    expect(rows[0]).toEqual(['class', 'student_id', 'name', 'q_hw1_q1_10pts', 'q_hw1_q2_7.5pts', 'hw1_total_17.5pts', 'hw1_percent', 'hw1_submitted', 'hw1_late', 'hw1_stale', 'new_total', 'new_percent', 'new_submitted', 'new_late', 'new_stale', 'q_half_q1_10pts', 'q_half_q2', 'half_total', 'half_percent', 'half_submitted', 'half_late', 'half_stale']);
    const back = parseCourseGradebook(toCsv(rows.map(r => [...r.slice(0, 3), ...r.slice(3).reverse()]))); expect(back.defs.hw1).toEqual({ questions: [{ id: 'q1' }, { id: 'q2' }], key: { maxPoints: { q1: 10, q2: 7.5 } } }); expect(back.defs.half.key.maxPoints).toEqual({ q1: 10 }); expect(back.rows[0].segments.hw1.points).toEqual({ q1: '5', q2: '' });
    expect(() => linkClass(emptyBook(), 'hw1', 'A', [])).toThrow(/Unknown assignment: hw1/);
  });
  it('awkward names survive, and ones that could be mixed up are refused', () => {
    const odd = ['unit', 'unit_1', 'q_unit', 'hw_total', 'hw_5pts', 'Ch. 2, part "b"'], b = emptyBook(); for (const a of odd) { addAssignment(b, a, qs, key); linkClass(b, a, 'A', [{ student_id: '1', name: 'Ann' }]); }
    odd.forEach((a, i) => upsertGrade(b, 'A', '1', a, { q1: String(i) }, qs, key)); const back = parseCourseGradebook(serializeCourseGradebook(b)); expect(back.order).toEqual(odd); expect(odd.map(a => back.rows[0].segments[a].points.q1)).toEqual(['0', '1', '2', '3', '4', '5']);
    const clash = emptyBook(); addAssignment(clash, 'hw', [{ id: 'x_q1' }], { maxPoints: {} }); addAssignment(clash, 'hw_x', [{ id: 'q2' }], { maxPoints: {} }); expect(() => serializeCourseGradebook(clash)).toThrow(/can't be told apart/);
  });
  it('counts graded questions, not just students with some points', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, key); linkClass(b, 'hw1', 'A', [{ student_id: '1', name: 'A' }]); const n = () => gradedQuestions(b.rows[0].segments.hw1, qs);
    expect(n()).toBe(0); upsertGrade(b, 'A', '1', 'hw1', { q1: '0' }, qs, key); expect(n()).toBe(1); upsertGrade(b, 'A', '1', 'hw1', { q2: '3' }, qs, key); expect(n()).toBe(2);
    expect(gradedQuestions(undefined, qs)).toBe(0);
  });
  it('two assignments: every value sits under its own column', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, key); addAssignment(b, 'hw2', qs, key);
    for (const a of ['hw1', 'hw2']) linkClass(b, a, 'A', [{ student_id: '1', name: 'Ann' }]);
    upsertGrade(b, 'A', '1', 'hw1', { q1: '1', q2: '2' }, qs, key); upsertGrade(b, 'A', '1', 'hw2', { q1: '3', q2: '4' }, qs, key);
    const [header, row] = parseCsv(serializeCourseGradebook(b)); const cell = (n: string) => row[header.indexOf(n)];
    expect(['q_hw1_q1_10pts', 'q_hw1_q2_10pts', 'hw1_total_20pts', 'hw1_percent', 'q_hw2_q1_10pts', 'q_hw2_q2_10pts', 'hw2_total_20pts', 'hw2_percent'].map(cell)).toEqual(['1', '2', '3', '15', '3', '4', '7', '35']);
  });
  it('says who turned it in and who is late, and the late flag stays', () => {
    let b = emptyBook(); addAssignment(b, 'hw1', qs, key); linkClass(b, 'hw1', 'A', ['1', '2', '3'].map(student_id => ({ student_id, name: 'x' }))); b.rows.push({ class: 'A', student_id: '4', name: 'x', orphaned: false, segments: {} }, { class: 'A', student_id: '5', name: 'x', orphaned: true, segments: { hw1: structuredClone(b.rows[0].segments.hw1) } });
    const pdfs = new Set(['2']), cells = () => { b = parseCourseGradebook(serializeCourseGradebook(markSubmitted(b, (_, id) => pdfs.has(id)))); b.rows[4].orphaned = true; return parseCsv(serializeCourseGradebook(b)).slice(1).map(r => r.slice(7, 9).join()); };
    upsertGrade(b, 'A', '3', 'hw1', { q1: '5' }, qs, key); expect(cells()).toEqual(['no,', 'yes,', 'yes,', 'N/A,', 'no,']); // 3: points without a PDF
    markMissingLate(b, 'hw1', 'A'); expect(cells()).toEqual(['no,yes', 'yes,', 'yes,', 'N/A,', 'no,']); // 5 left the class
    pdfs.add('1'); expect(cells()[0]).toBe('yes,yes'); // still late once it's in
    setLate(b, 'hw1', 'A', '1', false); setLate(b, 'hw1', 'A', '2', true); expect(cells().slice(0, 2)).toEqual(['yes,', 'yes,yes']); markMissingLate(b, 'hw1', 'A'); clearLate(b, 'hw1', 'A'); expect(b.rows.some(r => r.segments.hw1?.late)).toBe(false); // however it was set
    expect(() => setLate(b, 'hw1', 'A', '4', true)).toThrow(/wasn't given/); expect(() => upsertGrade(b, 'A', '4', 'hw1', { q1: '1' }, qs, key)).toThrow(/wasn't given/);
    pdfs.add('4'); expect(cells()[3]).toBe('yes,'); upsertGrade(b, 'A', '4', 'hw1', { q1: '1' }, qs, key); // turning in N/A work makes it theirs
  });
  it('bulk late actions and their undo stay in the selected class', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, key);
    linkClass(b, 'hw1', 'A', ['1', '2'].map(student_id => ({ student_id, name: 'x' }))); linkClass(b, 'hw1', 'B', [{ student_id: '3', name: 'x' }]);
    const flag = (cls: string, id: string) => b.rows.find(r => r.class === cls && r.student_id === id)!.segments.hw1.late;
    setLate(b, 'hw1', 'A', '2', true); setLate(b, 'hw1', 'B', '3', true); // individually set before the bulk action
    const marked = trackLate(b, { course: 'c', assignment: 'hw1', className: 'A', label: 'mark' }, () => { markMissingLate(b, 'hw1', 'A'); })!;
    expect([flag('A', '1'), flag('A', '2'), flag('B', '3')]).toEqual([true, true, true]);
    applyLateEntry(b, marked, 'undo'); expect([flag('A', '1'), flag('A', '2'), flag('B', '3')]).toEqual([false, true, true]);
    applyLateEntry(b, marked, 'redo'); expect(flag('A', '1')).toBe(true);
    const cleared = trackLate(b, { course: 'c', assignment: 'hw1', className: 'A', label: 'clear' }, () => { clearLate(b, 'hw1', 'A'); })!;
    expect([flag('A', '1'), flag('A', '2'), flag('B', '3')]).toEqual([false, false, true]);
    applyLateEntry(b, cleared, 'undo'); expect([flag('A', '1'), flag('A', '2'), flag('B', '3')]).toEqual([true, true, true]);
    applyLateEntry(b, cleared, 'redo'); expect([flag('A', '1'), flag('A', '2'), flag('B', '3')]).toEqual([false, false, true]);
    setLate(b, 'hw1', 'A', '2', true); expect(() => applyLateEntry(b, cleared, 'undo')).toThrow(/have changed since/);
    expect([flag('A', '1'), flag('A', '2'), flag('B', '3')]).toEqual([false, true, true]); // a mismatch late in the entry changes nothing
    expect(trackLate(b, { course: 'c', assignment: 'hw1', className: 'B', label: 'none' }, () => { markMissingLate(b, 'hw1', 'B'); })).toBeNull();
  });
  it('questions are always in number order, however they were drawn', () => {
    const at = (id: string) => ({ id, page: 1, region: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 } });
    expect(validateAnswerKey({ questions: ['q10', 'q2', 'q1'].map(at), maxPoints: {} }).questions.map(q => q.id)).toEqual(['q1', 'q2', 'q10']);
  });
  describe('changing the key after grading', () => {
    const q3 = { id: 'q3', page: 2, region: qs[0].region }, max3 = { maxPoints: { q1: 10, q2: 10, q3: 5 } };
    const graded = () => { // 1: both questions, 2: only q2, 3: nothing
      const b = emptyBook(); addAssignment(b, 'hw1', qs, key); linkClass(b, 'hw1', 'A', ['1', '2', '3'].map(student_id => ({ student_id, name: 'x' })));
      upsertGrade(b, 'A', '1', 'hw1', { q1: '4', q2: '5' }, qs, key); return upsertGrade(b, 'A', '2', 'hw1', { q2: '6' }, qs, key);
    };
    const seen = (b: ReturnType<typeof graded>) => b.rows.map(r => [r.segments.hw1.points.q1 ?? '', r.segments.hw1.points.q2 ?? '', r.segments.hw1.recheck.join('+')].join());
    it('adding a question keeps every point and needs no recheck, also once it gets max points', () => {
      const b = graded(); expect(pointsLost(b, 'hw1', [...qs, q3])).toEqual({ ids: [], students: 0 });
      applyKey(b, 'hw1', [...qs, q3], key); applyKey(b, 'hw1', [...qs, q3], max3);
      expect(seen(b)).toEqual(['4,5,', ',6,', ',,']); expect(gradedQuestions(b.rows[0].segments.hw1, [...qs, q3])).toBe(2);
      expect(parseCourseGradebook(serializeCourseGradebook(b)).rows[0].segments.hw1.points).toEqual({ q1: '4', q2: '5', q3: '' });
    });
    it('removing a question erases only its points', () => {
      const b = graded(); expect(pointsLost(b, 'hw1', [qs[0]])).toEqual({ ids: ['q2'], students: 2 }); applyKey(b, 'hw1', [qs[0]], { maxPoints: { q1: 10 } });
      expect(b.rows.map(r => r.segments.hw1.points)).toEqual([{ q1: '4' }, {}, {}]); expect(b.rows.every(r => !r.segments.hw1.recheck.length)).toBe(true);
    });
    it('changing a box or max points rechecks only that question, for students with points on it', () => {
      const moved = graded(); applyKey(moved, 'hw1', [{ ...qs[0], region: { ...qs[0].region, x: 0.01 } }, qs[1]], key); expect(seen(moved)).toEqual(['4,5,q1', ',6,', ',,']);
      const max = graded(); applyKey(max, 'hw1', qs, { maxPoints: { q1: 10, q2: 7 } }); expect(seen(max)).toEqual(['4,5,q2', ',6,q2', ',,']);
      const same = graded(); applyKey(same, 'hw1', qs, { maxPoints: { q2: 10, q1: 10 } }); expect(seen(same)).toEqual(['4,5,', ',6,', ',,']);
      const pdf = graded(); flagGraded(pdf, 'hw1'); expect(seen(pdf)).toEqual(['4,5,q1+q2', ',6,q2', ',,']);
    });
  });
  it('max follows the key and is blank until every question has points', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, { maxPoints: { q1: 10 } }); linkClass(b, 'hw1', 'A', [{ student_id: '1', name: 'Ann' }]);
    const cell = (n: string) => { const [h, r] = parseCsv(serializeCourseGradebook(b)); return r[h.indexOf(n)]; }, max = () => parseCsv(serializeCourseGradebook(b))[0].find(h => h.startsWith('hw1_total'));
    expect(max()).toBe('hw1_total'); recomputeAssignment(b, 'hw1', qs, key); expect(max()).toBe('hw1_total_20pts');
    upsertGrade(b, 'A', '1', 'hw1', { q1: '5', q2: '5' }, qs, key); expect(cell('hw1_percent')).toBe('50');
    recomputeAssignment(b, 'hw1', qs, { maxPoints: { q1: 5, q2: 7.5 } }); expect([max(), cell('hw1_percent')]).toEqual(['hw1_total_12.5pts', '80']);
  });
  it('rename keeps grades and matches the renamed folder', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, key); addAssignment(b, 'hw2', qs, key); linkClass(b, 'hw1', 'A', [{ student_id: '1', name: 'A' }]);
    upsertGrade(b, 'A', '1', 'hw1', { q1: '7.5' }, qs, key);
    expect(() => renameAssignment(b, 'hw1', 'hw2')).toThrow(/already exists/);
    renameAssignment(b, 'hw1', 'new');
    const back = parseCourseGradebook(serializeCourseGradebook(b));
    expect(back.rows[0].segments.new.points.q1).toBe('7.5'); expect(back.rows[0].segments.hw2.present).toBe(false);
  });
  it('says what is wrong with a damaged file', () => {
    const head = 'class,student_id,name,q_hw1_q1_10pts,hw1_total_10pts,hw1_percent,hw1_submitted,hw1_late,hw1_stale\n', read = (text: string) => () => parseCourseGradebook(text);
    expect(read(`${head}A,1,Ann,5,5,50,YES,,\n`)().rows[0].segments.hw1).toEqual({ present: true, points: { q1: '5' }, recheck: [], submitted: true, late: false });
    expect(read('')).toThrow(/empty/); expect(read('class,student_id\n')).toThrow(/first columns/); expect(read(head.replace('hw1_late,', ''))).toThrow(/hw1_late is missing/); expect(read(head.replace('q_hw1', 'q_hw2'))).toThrow(/doesn't know: q_hw2_q1_10pts/); expect(read(head.replace('hw1_stale', 'hw1_stale,hw1_excused,notes'))).toThrow(/doesn't know: hw1_excused, notes\. It may be from a newer version/);
    expect(read(head.replace('hw1_total', 'q_hw1_q1_5pts,hw1_total'))).toThrow(/q1 of hw1 has two columns/); expect(read(head.replace('hw1_late', 'hw1_percent'))).toThrow(/same title/);
    expect(read(`${head}A,1,Ann,,,,no,,\nA,1,Ann,,,,no,,\n`)).toThrow(/Duplicate/); expect(read(`${head}A,1,Ann\n`)).toThrow(/submitted value.*yes, no or N\/A/); expect(read(`${head}A,1,Ann,,,,no,maybe,\n`)).toThrow(/late value/); expect(read(`${head}A,1,Ann,x,,,yes,,\n`)).toThrow(/Invalid points/);
    expect(read(`${head}A,1,Ann,5,,,N/A,,\n`)).toThrow(/N\/A but has points/); expect(read(`${head}A,1,Ann,5,5,50,yes,,q9\n`)).toThrow(/Invalid stale value/); expect(read(`${head}A,1,Ann,5,5,50,yes,,TRUE\n`)().rows[0].segments.hw1.recheck).toEqual(['q1']);
  });
});
import { boxesOf, validateAnswerKey, validateBoxes, withBoxes } from '../src/core/answerKey';
describe('answer key + stale', () => {
  it('validates key.json, rejects bad regions/dup ids/unknown max', () => {
    expect(validateAnswerKey({ questions: qs, maxPoints: key.maxPoints }).questions).toHaveLength(2);
    expect(() => validateAnswerKey({ questions: [{ id: 'q1', page: 0, region: { x: 0, y: 0, width: 2, height: 1 } }], maxPoints: {} })).toThrow(/page must be/);
    expect(() => validateAnswerKey({ questions: qs, maxPoints: { q9: 5 } })).toThrow(/unknown question/);
    expect(() => validateAnswerKey({ questions: qs, maxPoints: { q1: -1 } })).toThrow(/non-negative/);
    for (const bad of [null, {}, { questions: qs }, { maxPoints: {} }, { questions: [null], maxPoints: {} }]) expect(() => validateAnswerKey(bad)).toThrow(/Invalid key.json/);
  });
  it('a recheck lists the questions left, survives a reload and clears as they are confirmed', () => {
    let b = emptyBook(); addAssignment(b, 'hw1', qs, key); linkClass(b, 'hw1', 'A', [{ student_id: '1', name: 'A' }]);
    const cell = () => { const [h, r] = parseCsv(serializeCourseGradebook(b)); return r[h.indexOf('hw1_stale')]; };
    const reload = () => { const boxes = b.defs; b = parseCourseGradebook(serializeCourseGradebook(b)); b.defs = boxes; };
    const confirm = (id: string) => { upsertGrade(b, 'A', '1', 'hw1', {}, qs, b.defs.hw1.key, { confirmed: id }); reload(); };
    upsertGrade(b, 'A', '1', 'hw1', { q1: '5', q2: '5' }, qs, key); applyKey(b, 'hw1', qs, { maxPoints: { q1: 6, q2: 10 } }); expect(cell()).toBe('q1');
    confirm('q2'); expect(cell()).toBe('q1'); applyKey(b, 'hw1', qs, { maxPoints: { q1: 6, q2: 9 } }); expect(cell()).toBe('true'); reload();
    confirm('q1'); expect(cell()).toBe('q2'); applyKey(b, 'hw1', [qs[0]], { maxPoints: { q1: 6 } }); expect(cell()).toBe(''); // deleting the last one left
  });
  it('confirm all clears every recheck and keeps the points', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, key); linkClass(b, 'hw1', 'A', ['1', '2'].map(student_id => ({ student_id, name: 'x' }))); for (const id of ['1', '2']) upsertGrade(b, 'A', id, 'hw1', { q1: '5' }, qs, key);
    flagGraded(b, 'hw1'); confirmAllRechecks(b, 'hw1'); expect(b.rows.map(r => r.segments.hw1)).toEqual(['5', '5'].map(q1 => ({ present: true, points: { q1 }, recheck: [], submitted: false, late: false })));
  });
  it('an assignment keeps only its boxes; the questions come from the gradebook', () => {
    const some = [...qs, { id: 'q3' }], saved = JSON.parse(JSON.stringify(boxesOf(some))); expect(Object.keys(saved.boxes)).toEqual(['q1', 'q2']); expect(withBoxes(some.map(q => ({ id: q.id })), validateBoxes(saved))).toEqual(some); expect(withBoxes([{ id: 'q2' }], saved.boxes)).toEqual([qs[1]]);
    for (const bad of [null, {}, { boxes: [] }, { boxes: { q1: null } }, { boxes: { q1: { page: 1 } } }, { boxes: { q1: { page: 0, region: qs[0].region } } }]) expect(() => validateBoxes(bad)).toThrow(/Invalid key.json/);
  });
});
describe('submissions', () => {
  const classes = [{ name: 'A', entries: [{ student_id: '001', name: 'Ann' }, { student_id: 'ab7', name: 'Bo' }] }, { name: 'B', entries: [{ student_id: '001', name: 'Cy' }, { student_id: '9', name: 'Di' }] }].map(c => ({ ...c, linked: true }));
  const pick = (...names: string[]) => names.map((name, i) => ({ name, path: `/${i}/${name}` }));
  it('matches by exact id across classes, ignoring case', () => {
    const { matches, skipped } = planSubmissions(pick('AB7.PDF', '9.pdf', '.DS_Store'), classes);
    expect(matches.map(m => `${m.className}/${m.student_id}`)).toEqual(['A/ab7', 'B/9']); expect(skipped).toEqual([]);
  });
  it('uses only linked classes, and names the class that is not linked', () => {
    const some = (linked: string) => classes.map(c => ({ ...c, linked: c.name === linked }));
    expect(planSubmissions(pick('9.pdf'), some('A'))).toEqual({ matches: [], skipped: ["9.pdf: this student is in B, which isn't linked to this assignment"] });
    expect(planSubmissions(pick('001.pdf'), some('B')).matches.map(m => m.className)).toEqual(['B']); // in both, but only B has this assignment
  });
  it('skips anything unclear instead of guessing', () => {
    const { matches, skipped } = planSubmissions(pick('001.pdf', '1.pdf', 'ab7 (1).pdf', 'notes.docx', '9.pdf', '9.PDF'), classes);
    expect(matches).toEqual([]); expect(skipped).toHaveLength(5);
    expect(skipped.join('\n')).toMatch(/001.pdf: matches more than one/); expect(skipped.join('\n')).toMatch(/more than one file for student 9/);
    expect(planSubmissions(pick('001.pdf'), [classes[0]]).matches).toHaveLength(1);
  });
});
describe('window state', () => {
  const laptop = { x: 0, y: 25, width: 1440, height: 875 }, external = { x: 1440, y: 0, width: 1920, height: 1080 };
  const onExternal = { bounds: { x: 1600, y: 50, width: 1000, height: 700 }, maximized: false };
  it('restores a visible window, including on a second screen', () => {
    expect(usableWindowState(onExternal, [laptop, external])).toEqual(onExternal);
    expect(usableWindowState({ bounds: { x: 0, y: 25, width: 1440, height: 875 }, maximized: true }, [laptop])?.maximized).toBe(true);
  });
  it('falls back when the screen is gone or the file is bad', () => {
    expect(usableWindowState(onExternal, [laptop])).toBeNull();
    expect(usableWindowState({ bounds: { x: 0, y: 890, width: 800, height: 600 }, maximized: false }, [laptop])).toBeNull();
    for (const bad of [null, {}, { bounds: { x: 0, y: 25, width: 'wide', height: 5 } }, { bounds: { x: 0, y: 25, width: 0, height: 0 } }]) expect(usableWindowState(bad, [laptop])).toBeNull();
  });
});

describe('class lists and the gradebook', () => {
  const list = (...ids: string[]) => ids.map(student_id => ({ student_id, name: 'x' })), has = (b: ReturnType<typeof emptyBook>, id: string, a = 'h1') => b.rows.find(r => r.student_id === id)?.segments[a].present;
  const book = () => { const b = addAssignment(emptyBook(), 'h1', qs, key); return addAssignment(b, 'h2', qs, key); };
  it('a list imported after linking gets the linked work, not N/A', () => {
    const { book: b } = applyManifestReplace(linkClass(book(), 'h1', 'A', []), 'A', [], list('1', '2'), ['h1']); expect([has(b, '1'), has(b, '2'), has(b, '1', 'h2')]).toEqual([true, true, false]);
  });
  it('students added one at a time get it too, until grading has started', () => {
    let b = applyManifestReplace(book(), 'A', [], list('1'), ['h1']).book; b = applyManifestReplace(b, 'A', list('1'), list('1', '2'), ['h1']).book; expect(has(b, '2')).toBe(true);
    upsertGrade(b, 'A', '1', 'h1', { q1: '.5' }, qs, key); expect(b.rows[0].segments.h1.points.q1).toBe('0.5');
    b = applyManifestReplace(b, 'A', list('1', '2'), list('1', '2', '3'), ['h1']).book; expect(has(b, '3')).toBe(false); expect(has(b, '2')).toBe(true);
  });
  it('a listed student without a row gets one, and nobody loses points', () => {
    const b = linkClass(book(), 'h1', 'A', list('1')); upsertGrade(b, 'A', '1', 'h1', { q1: '4' }, qs, key); syncClass(b, 'A', list('1', '2', '2'), ['h1']);
    expect(b.rows.map(r => r.student_id)).toEqual(['1', '2']); expect(b.rows[0].segments.h1.points.q1).toBe('4'); expect(has(b, '2')).toBe(false);
    const broken = syncClass(book(), 'A', list('1'), ['h1']); expect(has(broken, '1')).toBe(true); expect(() => upsertGrade(broken, 'A', '1', 'h1', { q1: '4' }, qs, key)).not.toThrow();
  });
  it('follows a list changed outside the app, and keeps the points of someone removed and put back', () => {
    const b = linkClass(book(), 'h1', 'A', list('1', '2')); upsertGrade(b, 'A', '2', 'h1', { q1: '4' }, qs, key);
    syncClass(b, 'A', [{ student_id: '1', name: 'Anna' }], ['h1']); expect(b.rows.map(r => [r.name, r.orphaned])).toEqual([['Anna', false], ['x', true]]);
    syncClass(b, 'A', list('1', '2'), ['h1']); expect(b.rows[1]).toMatchObject({ orphaned: false, segments: { h1: { points: { q1: '4' } } } });
  });
  it('a whole class marked N/A by an older version is given its work; one late student is not', () => {
    const { book: b } = applyManifestReplace(book(), 'A', [], list('1', '2')); expect(has(b, '1')).toBe(false); syncClass(b, 'A', list('1', '2'), ['h1']); expect(has(b, '1')).toBe(true);
    const late = applyManifestReplace(linkClass(book(), 'h1', 'A', list('1')), 'A', list('1'), list('1', '2')).book; syncClass(late, 'A', list('1', '2'), ['h1']); expect(has(late, '2')).toBe(false);
  });
});

describe('questions without a box', () => {
  it('are allowed in key.json, but half a box is not', () => {
    const ok = validateAnswerKey({ questions: [...freshQuestions(2), { ...qs[0], id: 'q3' }], maxPoints: { q1: 5 } }); expect(questionsWithoutBox(ok.questions)).toEqual(['q1', 'q2']); expect(missingKeyQuestions(ok.questions, 0)).toHaveLength(1);
    expect(() => validateAnswerKey({ questions: [{ id: 'q1', page: 1 }], maxPoints: {} })).toThrow(/not both/); expect(() => validateAnswerKey({ questions: [{ id: 'q1', region: qs[0].region }], maxPoints: {} })).toThrow(/not both/); expect(() => validateAnswerKey({ questions: [{ id: 'q1', page: 1, region: null }], maxPoints: {} })).toThrow();
  });
  it('starting the table over keeps points and asks for a recheck; fewer questions loses only the rest', () => {
    const b = linkClass(addAssignment(emptyBook(), 'h1', qs, key), 'h1', 'A', [{ student_id: '1', name: 'Ann' }]); upsertGrade(b, 'A', '1', 'h1', { q1: '4', q2: '5' }, qs, key);
    applyKey(b, 'h1', freshQuestions(2), key); expect(b.rows[0].segments.h1).toMatchObject({ points: { q1: '4', q2: '5' }, recheck: ['q1', 'q2'] }); expect(pointsLost(b, 'h1', freshQuestions(1))).toEqual({ ids: ['q2'], students: 1 });
  });
  it('a box moves and resizes, but stays on the page and never vanishes', () => {
    const r = { x: .2, y: .2, width: .4, height: .2 }, near = (a: object, b: Record<string, number>) => { for (const [k, v] of Object.entries(b)) expect((a as any)[k]).toBeCloseTo(v, 9); };
    near(adjustRegion(r, 'move', .1, -.1), { x: .3, y: .1, width: .4, height: .2 }); near(adjustRegion(r, 'move', 5, 5), { x: .6, y: .8, width: .4, height: .2 });
    near(adjustRegion(r, 'nw', -.1, .1), { x: .1, y: .3, width: .5, height: .1 }); near(adjustRegion(r, 'e', .1, .9), { x: .2, y: .2, width: .5, height: .2 }); near(adjustRegion(r, 'w', 9, 0), { x: .59, width: .01 });
    for (const h of ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw', 'move']) for (const d of [-3, -.1234567, .0371, 3]) expect(validateRegion(adjustRegion(r, h, d, -d))).toBeNull();
  });
});

describe('unsaved edits', () => {
  it('lists real changes only', () => {
    expect(editedIds(qs, { q1: '0.5', q2: '' }, { q1: '.5' })).toEqual([]); expect(editedIds(qs, {}, { q1: '0' })).toEqual(['q1']);
    expect(editedIds(qs, { q1: '4', q2: '3' }, { q1: '', q2: 'x' })).toEqual(['q1', 'q2']); expect(editedIds(qs, { q1: '4' }, { q1: '4.0' })).toEqual([]);
  });
  it('says what a save wrote', () => {
    expect(describeSave(qs, key.maxPoints, { q2: '3' }, { q1: '.5', q2: '4' }, null)).toEqual(['q1 0.5/10', 'q2 4/10 (was 3)']);
    expect(describeSave(qs, key.maxPoints, { q1: '3', q2: '4' }, { q1: '', q2: '4' }, 'q2')).toEqual(['q1 cleared (was 3)', 'q2 rechecked, still 4/10']);
    expect(describeSave(qs, key.maxPoints, { q1: '3' }, { q1: '3' }, null)).toEqual([]);
  });
});

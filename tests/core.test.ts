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

const all = () => true; // everyone handed something in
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
import { parseCourseGradebook, serializeCourseGradebook, addAssignment, linkClass, upsertGrade, applyManifestReplace, applyKey, pointsLost, recomputeAssignment, renameAssignment, removeAssignment, restoreAssignment, extractClassRows, restoreClassRows, emptyBook, expectedHeader, gradedQuestions, flagGraded, confirmAllRechecks, type Defs, syncClass } from '../src/core/courseGradebook';
const defs: Defs = { hw1: { questions: qs, key } };
describe('courseGradebook', () => {
  it('add/link/upsert, N/A vs blank', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, key);
    linkClass(b, 'hw1', 'A', [{ student_id: '001', name: 'Ann' }]);
    upsertGrade(b, 'A', '001', 'hw1', { q1: '5', q2: '10' }, qs, key);
    const csv = serializeCourseGradebook(b, b.defs, all);
    expect(parseCourseGradebook(csv, defs).rows[0].segments.hw1.points.q1).toBe('5');
    expect(() => upsertGrade(b, 'A', '999', 'hw1', {}, qs, key)).toThrow(/No gradebook row/);
    const b2 = emptyBook(); addAssignment(b2, 'hw1', qs, key); addAssignment(b2, 'hw2', qs, key);
    linkClass(b2, 'hw1', 'A', [{ student_id: '1', name: 'A' }]);
    expect(serializeCourseGradebook(b2, b2.defs, all)).toContain('N/A');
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
    const row = () => { const [h, r] = parseCsv(serializeCourseGradebook(b, b.defs, all)); return ['hw1_total', 'hw1_percent'].map(c => r[h.indexOf(c)]); };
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
    expect(serializeCourseGradebook(b, b.defs, all)).toContain('"100"');
  });
  it('segment and row extract + restore, collision', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, key); linkClass(b, 'hw1', 'A', [{ student_id: '1', name: 'A' }]);
    upsertGrade(b, 'A', '1', 'hw1', { q1: '7' }, qs, key);
    const { book: b2, segment } = removeAssignment(b, 'hw1');
    expect(b2.order).toEqual([]);
    b2.defs.hw1 = { questions: qs, key }; restoreAssignment(b2, segment);
    expect(b2.rows[0].segments.hw1.points.q1).toBe('7');
    expect(() => restoreAssignment(b2, segment)).toThrow(/collision/);
    const { book: b3, rows } = extractClassRows(b2, 'A'); expect(b3.rows).toEqual([]);
    restoreClassRows(b3, rows); expect(b3.rows).toHaveLength(1);
    expect(() => restoreClassRows(b3, rows)).toThrow(/collision/);
  });
  it('expectedHeader matches serialized header; extra on-disk assignment is a loud mismatch', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, key);
    expect(expectedHeader(defs)).toEqual(serializeCourseGradebook(b, b.defs, all).split(/\r?\n/, 1)[0].split(',').map(h => h.replaceAll('"', '')));
    // gradebook written before hw2 existed, but hw2 folder is on disk
    expect(() => parseCourseGradebook(serializeCourseGradebook(b, b.defs, all), { hw1: { questions: qs, key }, hw2: { questions: qs, key } })).toThrow(/Malformed.*Expected.*got/);
    expect(() => linkClass(emptyBook(), 'hw1', 'A', [])).toThrow(/Unknown assignment: hw1/);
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
    const [header, row] = parseCsv(serializeCourseGradebook(b, b.defs, all)); const cell = (n: string) => row[header.indexOf(n)];
    expect(['q_hw1_q1', 'q_hw1_q2', 'hw1_total', 'hw1_percent', 'q_hw2_q1', 'q_hw2_q2', 'hw2_total', 'hw2_percent'].map(cell)).toEqual(['1', '2', '3', '15', '3', '4', '7', '35']);
  });
  it('writes Missing until something is handed in or graded, and reads it back as blank', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, key); linkClass(b, 'hw1', 'A', ['1', '2', '3'].map(student_id => ({ student_id, name: 'x' })));
    upsertGrade(b, 'A', '3', 'hw1', { q1: '5' }, qs, key); // graded, then the PDF was removed
    const text = serializeCourseGradebook(b, b.defs, (_, id) => id === '2'); const [, one, two, three] = parseCsv(text);
    expect(one.slice(3)).toEqual(['Missing', 'Missing', 'Missing', '20', 'Missing', '']); expect(two.slice(3)).toEqual(['', '', '', '20', '', '']); expect(three.slice(3, 5)).toEqual(['5', '']);
    const again = parseCourseGradebook(text, b.defs); expect(again.rows[0].segments.hw1).toEqual({ present: true, points: { q1: '', q2: '' }, recheck: [] });
    upsertGrade(again, 'A', '1', 'hw1', { q1: '1', q2: '2' }, qs, key); expect(parseCsv(serializeCourseGradebook(again, again.defs, () => false))[1].slice(3, 6)).toEqual(['1', '2', '3']);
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
      expect(parseCourseGradebook(serializeCourseGradebook(b, b.defs, all), b.defs).rows[0].segments.hw1.points).toEqual({ q1: '4', q2: '5', q3: '' });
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
    const cell = (n: string) => { const [h, r] = parseCsv(serializeCourseGradebook(b, b.defs, all)); return r[h.indexOf(n)]; };
    expect(cell('hw1_max')).toBe(''); recomputeAssignment(b, 'hw1', qs, key); expect(cell('hw1_max')).toBe('20'); // shown before anything is graded
    upsertGrade(b, 'A', '1', 'hw1', { q1: '5', q2: '5' }, qs, key); expect(cell('hw1_percent')).toBe('50');
    recomputeAssignment(b, 'hw1', qs, { maxPoints: { q1: 5, q2: 7.5 } }); expect([cell('hw1_max'), cell('hw1_percent')]).toEqual(['12.5', '80']);
  });
  it('opens a gradebook from before the max column, and adds it on save', () => {
    const old = 'class,student_id,name,q_hw1_q1,q_hw1_q2,hw1_total,hw1_percent,hw1_stale\nA,1,Ann,5,6,11,55,\nA,2,Bo,N/A,N/A,N/A,N/A,N/A\n';
    const b = parseCourseGradebook(old, defs); expect(b.rows[0].segments.hw1.points).toEqual({ q1: '5', q2: '6' }); expect(b.rows[1].segments.hw1.present).toBe(false);
    const again = serializeCourseGradebook(b, b.defs, all); expect(again).toContain('"hw1_max"'); expect(parseCourseGradebook(again, defs).rows).toEqual(b.rows);
    expect(() => parseCourseGradebook(old.replace('hw1_total', 'hw1_other'), defs)).toThrow(/Malformed/);
  });
  it('rename keeps grades and matches the renamed folder', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, key); addAssignment(b, 'hw2', qs, key); linkClass(b, 'hw1', 'A', [{ student_id: '1', name: 'A' }]);
    upsertGrade(b, 'A', '1', 'hw1', { q1: '7.5' }, qs, key);
    expect(() => renameAssignment(b, 'hw1', 'hw2')).toThrow(/already exists/);
    renameAssignment(b, 'hw1', 'new');
    const back = parseCourseGradebook(serializeCourseGradebook(b, b.defs, all), { new: { questions: qs, key }, hw2: { questions: qs, key } });
    expect(back.rows[0].segments.new.points.q1).toBe('7.5'); expect(back.rows[0].segments.hw2.present).toBe(false);
  });
  it('rejects malformed header and duplicate keys', () => {
    expect(() => parseCourseGradebook('class,student_id\n', defs)).toThrow(/Malformed/);
    expect(() => parseCourseGradebook(serializeCourseGradebook((() => { const b = emptyBook(); addAssignment(b, 'hw1', qs, key); linkClass(b, 'hw1', 'A', [{ student_id: '1', name: 'A' }]); return b; })(), defs, all).replace(/"A","1","A"/, '"A","1","A"\r\n"A","1","A"'), defs)).toThrow(/Duplicate/);
  });
});
import { validateAnswerKey } from '../src/core/answerKey';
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
    const cell = () => { const [h, r] = parseCsv(serializeCourseGradebook(b, b.defs, all)); return r[h.indexOf('hw1_stale')]; };
    const reload = () => { b = parseCourseGradebook(serializeCourseGradebook(b, b.defs, all), b.defs); };
    const confirm = (id: string) => { upsertGrade(b, 'A', '1', 'hw1', {}, qs, b.defs.hw1.key, { confirmed: id }); reload(); };
    upsertGrade(b, 'A', '1', 'hw1', { q1: '5', q2: '5' }, qs, key); applyKey(b, 'hw1', qs, { maxPoints: { q1: 6, q2: 10 } }); expect(cell()).toBe('q1');
    confirm('q2'); expect(cell()).toBe('q1'); applyKey(b, 'hw1', qs, { maxPoints: { q1: 6, q2: 9 } }); expect(cell()).toBe('true'); reload();
    confirm('q1'); expect(cell()).toBe('q2'); applyKey(b, 'hw1', [qs[0]], { maxPoints: { q1: 6 } }); expect(cell()).toBe(''); // deleting the last one left
  });
  it('confirm all clears every recheck and keeps the points', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, key); linkClass(b, 'hw1', 'A', ['1', '2'].map(student_id => ({ student_id, name: 'x' }))); for (const id of ['1', '2']) upsertGrade(b, 'A', id, 'hw1', { q1: '5' }, qs, key);
    flagGraded(b, 'hw1'); confirmAllRechecks(b, 'hw1'); expect(b.rows.map(r => r.segments.hw1)).toEqual(['5', '5'].map(q1 => ({ present: true, points: { q1 }, recheck: [] })));
  });
  it('rejects a stale value that names an unknown question', () => {
    expect(() => parseCourseGradebook('class,student_id,name,q_hw1_q1,q_hw1_q2,hw1_total,hw1_max,hw1_percent,hw1_stale\nA,1,Ann,5,6,11,20,55,q9\n', { hw1: { questions: qs, key } })).toThrow(/Invalid stale value/);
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

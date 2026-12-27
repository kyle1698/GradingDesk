import { describe, it, expect } from 'vitest';
import { parseCsv, toCsv } from '../src/core/csv';
import { parseManifest, matchPdfs } from '../src/core/manifest';
import { validateName, assertUniqueCaseInsensitive } from '../src/core/names';
import { validateRegion, overlappingRegions, missingKeyQuestions } from '../src/core/regions';
import { parsePoints, computeRow, gradebookToCsv, parseGradebook } from '../src/core/gradebook';
import { compileCourse } from '../src/core/compiler';
import { gradebookToLms } from '../src/core/translator';
import type { Question, KeyDoc } from '../src/core/types';

const qs: Question[] = [{ id: 'q1', page: 1, region: { x: 0, y: 0, width: .5, height: .5 } }, { id: 'q2', page: 1, region: { x: .5, y: 0, width: .5, height: .5 } }];
const key: KeyDoc = { maxPoints: { q1: 10, q2: 10 } };

describe('csv/manifest', () => {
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
  it('rejects separators and reserved names', () => { expect(validateName('a/b')).not.toBeNull(); expect(validateName('CON')).not.toBeNull(); expect(validateName('classA')).toBeNull(); });
  it('case-insensitive uniqueness', () => { expect(assertUniqueCaseInsensitive(['A', 'a'])).not.toBeNull(); });
  it('region validation and overlap warning', () => { expect(validateRegion({ x: 0, y: 0, width: 0, height: .5 })).not.toBeNull(); expect(overlappingRegions([{ id: 'a', page: 1, region: { x: 0, y: 0, width: .6, height: .5 } }, { id: 'b', page: 1, region: { x: .5, y: 0, width: .5, height: .5 } }])).toHaveLength(1); });
  it('missing key pages', () => { expect(missingKeyQuestions([{ id: 'q2', page: 2, region: { x: 0, y: 0, width: .5, height: .5 } }], 1)).toHaveLength(1); });
});
describe('gradebook', () => {
  it('points: decimals and above-max ok, negatives/comma rejected', () => { expect(parsePoints('7.5')).toBe(7.5); expect(parsePoints('12')).toBe(12); expect(parsePoints('-1')).toBeNull(); expect(parsePoints('7,5')).toBeNull(); expect(parsePoints('')).toBeNull(); });
  it('partial has no total/percent; graded computes, percent may exceed 100', () => {
    expect(computeRow('1', 'A', { q1: '5' }, qs, key).status).toBe('partial');
    const r = computeRow('1', 'A', { q1: '12', q2: '10' }, qs, key); expect(r.status).toBe('graded'); expect(r.total).toBe('22'); expect(r.percent).toBe('110');
  });
  it('max 0 yields no percent', () => { expect(computeRow('1', 'A', { q1: '0', q2: '0' }, qs, { maxPoints: {} }).percent).toBe(''); });
  it('round-trips and preserves points', () => { const csv = gradebookToCsv([computeRow('00123', 'A', { q1: '5', q2: '' }, qs, key)], qs); expect(parseGradebook(csv, qs, key).rows[0].points.q1).toBe('5'); });
});
describe('compiler/translator', () => {
  it('long-form across classes, skips malformed', () => {
    const csv = gradebookToCsv([computeRow('1', 'A', { q1: '5', q2: '5' }, qs, key)], qs);
    const { csv: out, issues } = compileCourse([{ course: 'algebra1', className: 'classA', assignment: 'assignmentA', csv }, { course: 'algebra1', className: 'classB', assignment: 'assignmentA', csv: 'bad\n' }]);
    expect(parseCsv(out)).toHaveLength(3); expect(issues.length).toBeGreaterThan(0);
  });
  it('LMS output', () => { expect(gradebookToLms(gradebookToCsv([computeRow('1', 'A', { q1: '5', q2: '5' }, qs, key)], qs))).toContain('"1","10"'); });
});
import { trashPath, updateRecents, pruneRecents, classRenameTargets, findCollisions } from '../src/core/workspace';
describe('workspace', () => {
  it('trash path under .trash with timestamp', () => { expect(trashPath('/ws/', 'Math', '2026-01-01T00:00:00.000Z')).toBe('/ws/.trash/2026-01-01T00-00-00-000Z-Math'); });
  it('recents dedupe, cap 5, prune missing', () => { expect(updateRecents(['a','b'], 'A')).toEqual(['A','b']); expect(updateRecents(['1','2','3','4','5'], '6')).toHaveLength(5); expect(pruneRecents(['a','b'], p => p === 'a')).toEqual(['a']); });
  it('class rename targets manifest + folders, collisions detected', () => { const t = classRenameTargets(['hw1','hw2'], 'A', 'B'); expect(t).toHaveLength(3); expect(findCollisions(t, new Set(['assignments/hw1/B']))).toEqual(['assignments/hw1/B']); });
});
import { parseCourseGradebook, serializeCourseGradebook, addAssignment, linkClass, upsertGrade, applyManifestReplace, resetAssignmentGrades, recomputeAssignment, removeAssignment, restoreAssignment, extractClassRows, restoreClassRows, emptyBook, expectedHeader, type Defs } from '../src/core/courseGradebook';
const defs: Defs = { hw1: { questions: qs, key } };
describe('courseGradebook', () => {
  it('add/link/upsert, N/A vs blank', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, key);
    linkClass(b, 'hw1', 'A', [{ student_id: '001', name: 'Ann' }]);
    upsertGrade(b, 'A', '001', 'hw1', { q1: '5', q2: '10' }, qs, key);
    const csv = serializeCourseGradebook(b, b.defs);
    expect(parseCourseGradebook(csv, defs).rows[0].segments.hw1.points.q1).toBe('5');
    expect(() => upsertGrade(b, 'A', '999', 'hw1', {}, qs, key)).toThrow(/No gradebook row/);
    const b2 = emptyBook(); addAssignment(b2, 'hw1', qs, key); addAssignment(b2, 'hw2', qs, key);
    linkClass(b2, 'hw1', 'A', [{ student_id: '1', name: 'A' }]);
    expect(serializeCourseGradebook(b2, b2.defs)).toContain('N/A');
  });
  it('manifest replace: new N/A, dropped orphaned, rename', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, key); linkClass(b, 'hw1', 'A', [{ student_id: '1', name: 'Old' }, { student_id: '2', name: 'Drop' }]);
    const r = applyManifestReplace(b, 'A', [{ student_id: '1', name: 'Old' }, { student_id: '2', name: 'Drop' }], [{ student_id: '1', name: 'New' }, { student_id: '3', name: 'Add' }]);
    expect(r.added).toHaveLength(1); expect(r.removed).toHaveLength(1); expect(r.renamed).toHaveLength(1);
    expect(r.book.rows.find(x => x.student_id === '2')!.orphaned).toBe(true);
    expect(r.book.rows.find(x => x.student_id === '3')!.segments.hw1.present).toBe(false);
  });
  it('question reset and key recompute', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, key); linkClass(b, 'hw1', 'A', [{ student_id: '1', name: 'A' }]);
    upsertGrade(b, 'A', '1', 'hw1', { q1: '5', q2: '5' }, qs, key);
    resetAssignmentGrades(b, 'hw1'); expect(b.rows[0].segments.hw1.points).toEqual({});
    upsertGrade(b, 'A', '1', 'hw1', { q1: '5', q2: '5' }, qs, key);
    recomputeAssignment(b, 'hw1', qs, { maxPoints: { q1: 5, q2: 5 } });
    expect(serializeCourseGradebook(b, b.defs)).toContain('"100"');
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
    expect(expectedHeader(defs)).toEqual(serializeCourseGradebook(b, b.defs).split(/\r?\n/, 1)[0].split(',').map(h => h.replaceAll('"', '')));
    // gradebook written before hw2 existed, but hw2 folder is on disk
    expect(() => parseCourseGradebook(serializeCourseGradebook(b, b.defs), { hw1: { questions: qs, key }, hw2: { questions: qs, key } })).toThrow(/Malformed.*Expected.*got/);
    expect(() => linkClass(emptyBook(), 'hw1', 'A', [])).toThrow(/Unknown assignment: hw1/);
  });
  it('rejects malformed header and duplicate keys', () => {
    expect(() => parseCourseGradebook('class,student_id\n', defs)).toThrow(/Malformed/);
    expect(() => parseCourseGradebook(serializeCourseGradebook((() => { const b = emptyBook(); addAssignment(b, 'hw1', qs, key); linkClass(b, 'hw1', 'A', [{ student_id: '1', name: 'A' }]); return b; })(), defs).replace(/"A","1","A"/, '"A","1","A"\r\n"A","1","A"'), defs)).toThrow(/Duplicate/);
  });
});
import { validateAssignmentBundle } from '../src/core/bundle';
describe('bundle + stale', () => {
  it('validates bundle, rejects bad regions/dup ids/unknown max', () => {
    expect(validateAssignmentBundle({ questions: qs }, key).questions).toHaveLength(2);
    expect(() => validateAssignmentBundle({ questions: [{ id: 'q1', page: 0, region: { x: 0, y: 0, width: 2, height: 1 } }] }, key)).toThrow(/Invalid template/);
    expect(() => validateAssignmentBundle({ questions: qs }, { maxPoints: { q9: 5 } })).toThrow(/unknown question/);
    expect(() => validateAssignmentBundle({ questions: qs }, { maxPoints: { q1: -1 } })).toThrow(/non-negative/);
  });
  it('grade:save clears stale via upsertGrade', () => {
    const b = emptyBook(); addAssignment(b, 'hw1', qs, key); linkClass(b, 'hw1', 'A', [{ student_id: '1', name: 'A' }]);
    upsertGrade(b, 'A', '1', 'hw1', { q1: '5' }, qs, key); b.rows[0].segments.hw1.stale = true;
    upsertGrade(b, 'A', '1', 'hw1', { q2: '5' }, qs, key); expect(b.rows[0].segments.hw1.stale).toBe(false);
  });
});

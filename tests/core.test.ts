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
  it('class rename targets manifest + folders + gradebooks, collisions detected', () => { const t = classRenameTargets(['hw1','hw2'], 'A', 'B'); expect(t).toHaveLength(5); expect(findCollisions(t, new Set(['assignments/hw1/B']))).toEqual(['assignments/hw1/B']); });
});

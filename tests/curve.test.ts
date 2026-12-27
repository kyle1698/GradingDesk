import { describe, it, expect } from 'vitest';
import { curveProblem, curveScores, describeCurve, type Curve } from '../src/core/curve';
import { addAssignment, emptyBook, linkClass, upsertGrade } from '../src/core/courseGradebook';
import { buildGradebook } from '../src/core/finalGrades';
import type { GradeFormat } from '../src/core/gradeFormat';

const scores = [['p2', 50], ['p2', 72], ['p3', 64], ['p3', 80]].map(([className, percent]) => ({ className: className as string, percent: percent as number })); // averages: p2 61, p3 72, all 66.5
const curve = (c: Curve, s = scores) => curveScores(s, c).map(x => x === null ? null : Math.round(x * 100) / 100);

describe('curves', () => {
  it('one curve gives everyone the same; per class works each class out on its own', () => {
    expect(curve({ kind: 'average', amount: 75 })).toEqual([58.5, 80.5, 72.5, 88.5]); expect(curve({ kind: 'average', amount: 75, perClass: true })).toEqual([64, 86, 67, 83]);
    expect(curve({ kind: 'top' })).toEqual([62.5, 90, 80, 100]); expect(curve({ kind: 'top', perClass: true })).toEqual([69.44, 100, 80, 100]);
  });
  it('adding until the top score is 100% gives everyone the same points', () => {
    expect(curve({ kind: 'topAdd' })).toEqual([70, 92, 84, 100]); expect(curve({ kind: 'topAdd', perClass: true })).toEqual([78, 100, 84, 100]); expect(curve({ kind: 'topAdd', classes: ['p2'] })).toEqual([78, 100, null, null]);
    expect(curve({ kind: 'topAdd' }, [{ className: 'a', percent: 104 }, { className: 'a', percent: 60 }])).toEqual([104, 60]); expect(curveProblem({ kind: 'topAdd' })).toBeNull();
  });
  it('stops at 100% unless allowed, and keeps extra credit that was earned', () => {
    const s = [80, 98, 104].map(percent => ({ className: 'a', percent }));
    expect(curve({ kind: 'average', amount: 99 }, s)).toEqual([85, 100, 104]); expect(curve({ kind: 'average', amount: 99, over100: true }, s)).toEqual([85, 103, 109]);
  });
  it('never lowers a grade', () => {
    expect(curve({ kind: 'average', amount: 40 })).toEqual([50, 72, 64, 80]); expect(curve({ kind: 'top' }, [{ className: 'a', percent: 110 }, { className: 'a', percent: 50 }])).toEqual([110, 50]); expect(curve({ kind: 'top' }, [{ className: 'a', percent: 0 }])).toEqual([0]); expect(curve({ kind: 'top' }, [])).toEqual([]);
  });
  it('leaves out classes that were not picked, and their scores', () => {
    expect(curve({ kind: 'average', amount: 75, classes: ['p2'] })).toEqual([64, 86, null, null]);
  });
  it('says what is wrong, and describes itself', () => {
    expect(curveProblem({ kind: 'average' })).toMatch(/average to reach/); expect(curveProblem({ kind: 'average', amount: 0 })).toMatch(/above 0/); expect(curveProblem({ kind: 'top', classes: [] })).toMatch(/at least one class/); expect(curveProblem({ kind: 'top' })).toBeNull();
    expect(describeCurve({ kind: 'average', amount: 75, classes: ['p2', 'p3'], perClass: true, over100: true })).toBe('average to 75%, p2 and p3, each class separately, can pass 100%'); expect(describeCurve({ kind: 'topAdd' })).toBe('top score to 100% by adding');
  });
  it('reaches final grades without changing scores; missing work is not curved', () => {
    const q = [{ id: 'q1', page: 1, region: { x: 0, y: 0, width: 0.5, height: 0.5 } }], key = { maxPoints: { q1: 20 } }, kids = [{ student_id: '01', name: 'Ann' }, { student_id: '02', name: 'Bob' }, { student_id: '03', name: 'Cat' }], book = emptyBook();
    addAssignment(book, 't1', q, key); linkClass(book, 't1', 'a1', kids); upsertGrade(book, 'a1', '01', 't1', { q1: '10' }, q, key); upsertGrade(book, 'a1', '02', 't1', { q1: '16' }, q, key);
    const format: GradeFormat = { sections: [{ name: 'Tests', weight: 100, combine: 'percentages' }], assignments: { t1: { section: 'Tests', missingAs: 0, curve: { kind: 'average', amount: 75 } } }, finalCurve: { kind: 'average', amount: 65 } };
    const [ann, bob, cat] = buildGradebook(book, format, [{ name: 'a1', entries: kids }], (_c, id) => id !== '03').students;
    expect(ann.scores.t1).toMatchObject({ earned: 10, points: { q1: '10' }, curved: 60 }); expect([ann.uncurved, ann.final]).toEqual([60, 75]); expect([bob.uncurved, bob.final]).toEqual([90, 100]);
    expect(cat.scores.t1).toMatchObject({ status: 'Missing', curved: null, counts: { earned: 0, max: 20 } });
  });
});

import { describe, it, expect } from 'vitest';
import { curveBoosts, curveProblem, curveScores, describeCurve, type Curve } from '../src/core/curve';
import { addAssignment, emptyBook, linkClass, upsertGrade } from '../src/core/courseGradebook';
import { buildGradebook } from '../src/core/finalGrades';
import type { GradebookRules } from '../src/core/gradebookRules';

const scores = [['p2', 50], ['p2', 72], ['p3', 64], ['p3', 80]].map(([className, percent]) => ({ className: className as string, percent: percent as number })); // averages: p2 61, p3 72, all 66.5
const curve = (c: Curve, s = scores) => curveScores(s, c).map(x => x === null ? null : Math.round(x * 100) / 100);

describe('curves', () => {
  it('each class gets its own curve unless they are lumped', () => {
    expect(curve({ kind: 'average', amount: 75 })).toEqual([64, 86, 67, 83]); expect(curve({ kind: 'average', amount: 75, lump: true })).toEqual([58.5, 80.5, 72.5, 88.5]);
    expect(curve({ kind: 'topAdd' })).toEqual([78, 100, 84, 100]); expect(curve({ kind: 'topAdd', lump: true })).toEqual([70, 92, 84, 100]);
    expect(curve({ kind: 'top' })).toEqual([69.44, 100, 80, 100]); expect(curve({ kind: 'top', lump: true })).toEqual([62.5, 90, 80, 100]);
  });
  it('says what each class gets', () => {
    const says = (c: Curve) => [...curveBoosts(scores, c)].map(x => x.join(' ')); expect(says({ kind: 'topAdd' })).toEqual(['p2 +28%', 'p3 +20%']); expect(says({ kind: 'top', lump: true })).toEqual(['p2 ×1.25', 'p3 ×1.25']); expect(says({ kind: 'average', amount: 70 })).toEqual(['p2 +9%', 'p3 no change']);
  });
  it('stops at 100% unless allowed, and keeps extra credit that was earned', () => {
    const s = [80, 98, 104].map(percent => ({ className: 'a', percent }));
    expect(curve({ kind: 'average', amount: 99 }, s)).toEqual([85, 100, 104]); expect(curve({ kind: 'average', amount: 99, over100: true }, s)).toEqual([85, 103, 109]);
  });
  it('never lowers a grade', () => {
    const s = [110, 50].map(percent => ({ className: 'a', percent })); for (const c of [{ kind: 'topAdd' }, { kind: 'top' }, { kind: 'average', amount: 40 }] as Curve[]) expect(curve(c, s)).toEqual([110, 50]);
    expect(curve({ kind: 'top' }, [])).toEqual([]);
  });
  it('a class with nothing above 0% is not curved, but one 0% among others gets what everyone gets', () => {
    const s = [['a', 0], ['a', 0], ['b', 0], ['b', 80]].map(([className, percent]) => ({ className: className as string, percent: percent as number }));
    expect(curve({ kind: 'topAdd' }, s)).toEqual([0, 0, 20, 100]); expect(curve({ kind: 'top' }, s)).toEqual([0, 0, 0, 100]); expect(curve({ kind: 'average', amount: 60 }, s)).toEqual([0, 0, 20, 100]);
  });
  it('says what is wrong, and describes itself', () => {
    expect(curveProblem({ kind: 'average' })).toMatch(/average to reach/); expect(curveProblem({ kind: 'average', amount: 0 })).toMatch(/above 0/); expect(curveProblem({ kind: 'topAdd' })).toBeNull();
    expect(describeCurve({ kind: 'average', amount: 75, lump: true, over100: true })).toBe('Shift average to 75%, all classes lumped, can pass 100%'); expect(describeCurve({ kind: 'topAdd' })).toBe('Shift to 100%');
  });
  it('reaches final grades without changing scores; missing work is not curved', () => {
    const q = [{ id: 'q1', page: 1, region: { x: 0, y: 0, width: 0.5, height: 0.5 } }], key = { maxPoints: { q1: 20 } }, kids = [{ student_id: '01', name: 'Ann' }, { student_id: '02', name: 'Bob' }, { student_id: '03', name: 'Cat' }], book = emptyBook();
    addAssignment(book, 't1', q, key); linkClass(book, 't1', 'a1', kids); upsertGrade(book, 'a1', '01', 't1', { q1: '10' }, q, key); upsertGrade(book, 'a1', '02', 't1', { q1: '16' }, q, key);
    const format: GradebookRules = { sections: [{ name: 'Tests', weight: 100, combine: 'percentages' }], assignments: { t1: { section: 'Tests', missingAs: 0, curve: { kind: 'average', amount: 75 } } }, finalCurve: { kind: 'average', amount: 90 } };
    const [ann, bob, cat] = buildGradebook(book, format, [{ name: 'a1', entries: kids }], (_c, id) => id !== '03').students;
    expect(ann.scores.t1).toMatchObject({ earned: 10, points: { q1: '10' }, curved: 60 }); expect([ann.uncurved, ann.final]).toEqual([60, 75]); expect([bob.uncurved, bob.final]).toEqual([90, 100]);
    expect(cat.scores.t1).toMatchObject({ status: 'Missing', curved: null, counts: { earned: 0, max: 20 } }); expect(cat.final).toBe(0);
  });
  it('a final made only of missing work is not curved', () => {
    const q = [{ id: 'q1', page: 1, region: { x: 0, y: 0, width: 0.5, height: 0.5 } }], key = { maxPoints: { q1: 10 } }, a1 = [{ student_id: '01', name: 'Ann' }, { student_id: '02', name: 'Bob' }], a2 = [{ student_id: '10', name: 'Cat' }], book = emptyBook();
    addAssignment(book, 't1', q, key); linkClass(book, 't1', 'a1', a1); linkClass(book, 't1', 'a2', a2); upsertGrade(book, 'a1', '01', 't1', { q1: '7' }, q, key);
    const format = (lump: boolean): GradebookRules => ({ sections: [{ name: 'Tests', weight: 100, combine: 'percentages' }], assignments: { t1: { section: 'Tests', missingAs: 0 } }, finalCurve: { kind: 'topAdd', lump } });
    for (const lump of [false, true]) expect(buildGradebook(book, format(lump), [{ name: 'a1', entries: a1 }, { name: 'a2', entries: a2 }], (_c, id) => id === '01').students.map(s => s.final)).toEqual([100, 0, 0]);
  });
});

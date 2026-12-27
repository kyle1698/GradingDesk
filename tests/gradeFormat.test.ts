import { describe, it, expect } from 'vitest';
import { formatProblem, isTotalPoints, totalPoints, validateGradeFormat, withAssignment, withoutAssignment, type GradeFormat } from '../src/core/gradeFormat';

const weighted: GradeFormat = { sections: [{ name: 'Homework', weight: 40, combine: 'percentages' }, { name: 'Tests', weight: 60, combine: 'points' }], assignments: { hw1: { section: 'Homework' } } };
const weights = (...w: number[]) => formatProblem({ sections: w.map((weight, i) => ({ name: `s${i}`, weight, combine: 'points' })), assignments: {} });
describe('grade format', () => {
  it('total points is one section that takes every assignment', () => {
    const f = totalPoints(['a', 'b']); expect(isTotalPoints(f)).toBe(true); expect(formatProblem(f)).toBeNull(); expect(withAssignment(f, 'c').assignments.c.section).toBe('All work');
    expect(isTotalPoints(weighted)).toBe(false);
  });
  it('weights must be above 0 and add up to 100', () => {
    expect(weights(40, 60)).toBeNull(); expect(weights(33.33, 33.33, 33.33)).toBeNull(); expect(weights(40, 50)).toMatch(/90%, not 100%/);
    expect(weights(100, 0)).toMatch(/above 0/); expect(weights(NaN, 100)).toMatch(/above 0/); expect(weights()).toMatch(/at least one/);
  });
  it('section names must be filled in and different', () => {
    const named = (...names: string[]) => formatProblem({ sections: names.map(name => ({ name, weight: 100 / names.length, combine: 'points' })), assignments: {} });
    expect(named('Tests', ' ')).toMatch(/needs a name/); expect(named('Tests', 'tests')).toMatch(/Two sections/);
  });
  it('with several sections, a new assignment has to pick a real one', () => {
    expect(() => withAssignment(weighted, 't1')).toThrow(/Pick a section for t1: Homework, Tests/); expect(() => withAssignment(weighted, 't1', 'Labs')).toThrow(/Pick a section/);
    const f = withAssignment(weighted, 't1', 'Tests'); expect(f.assignments).toEqual({ hw1: { section: 'Homework' }, t1: { section: 'Tests' } }); expect(withoutAssignment(f, 'hw1').assignments).toEqual({ t1: { section: 'Tests' } });
  });
  it('rejects a damaged file', () => {
    expect(validateGradeFormat(JSON.parse(JSON.stringify(weighted)))).toEqual(weighted);
    for (const bad of [null, {}, { sections: [], assignments: {} }, { ...weighted, sections: [{ name: 'A', weight: '100', combine: 'points' }] }, { ...weighted, assignments: { hw1: { section: 'Gone' } } }]) expect(() => validateGradeFormat(bad)).toThrow(/Invalid grade format/);
  });
});

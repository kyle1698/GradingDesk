import { describe, it, expect } from 'vitest';
import { formatProblem, formatProblems, FORMAT_VERSION, isTotalPoints, needsRelease, pickChoices, pickDue, renameClassInRules, renameInRules, rulesFromFile, rulesToFile, setChoice, setDue, sharedByAll, setCurve, validDueDate, withChoices, withDue, withoutChoices, withoutDue, totalPoints, validateRules, withAssignment, withoutAssignment, type GradebookRules } from '../src/core/gradebookRules';

const weighted: GradebookRules = { sections: [{ name: 'Homework', weight: 40, combine: 'percentages' }, { name: 'Tests', weight: 60, combine: 'points' }], assignments: { hw1: { section: 'Homework' } } };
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
  it('curves are saved, removed, and kept when other settings change', () => {
    const add = { kind: 'average' as const, amount: 5, lump: true }, f = setCurve(setCurve(weighted, 'hw1', add), null, { kind: 'top' });
    expect(f.assignments.hw1).toEqual({ section: 'Homework', curve: add }); expect(f.finalCurve).toEqual({ kind: 'top' }); expect(validateRules(JSON.parse(JSON.stringify(f)))).toEqual(f);
    expect(setCurve(setCurve(f, 'hw1', null), null, null)).toEqual(weighted); expect(totalPoints(['hw1'], f)).toMatchObject({ finalCurve: { kind: 'top' }, assignments: { hw1: { section: 'All work', curve: add } } });
    expect(withAssignment(f, 't1', 'Tests', { missingAs: 0, curve: add }).assignments.t1).toEqual({ section: 'Tests', missingAs: 0, curve: add });
    expect(() => setCurve(weighted, 'gone', add)).toThrow(/Pick a section/); expect(() => setCurve(weighted, 'hw1', { kind: 'average' })).toThrow(/average to reach/);
  });
  it('rejects a damaged file', () => {
    expect(validateRules(JSON.parse(JSON.stringify(weighted)))).toEqual(weighted);
    for (const bad of [null, {}, { sections: [], assignments: {} }, { ...weighted, sections: [{ name: 'A', weight: '100', combine: 'points' }] }, { ...weighted, assignments: { hw1: { section: 'Gone' } } }, { ...weighted, finalCurve: { kind: 'magic' } }, { ...weighted, assignments: { hw1: { section: 'Homework', curve: { kind: 'average', amount: -5 } } } }]) expect(() => validateRules(bad)).toThrow(/Invalid gradebook rules/);
  });
});

it('says which section or assignment each problem is in', () => {
  const at = (names: string[], w: number[], assignments = {}) => formatProblems({ sections: names.map((name, i) => ({ name, weight: w[i], combine: 'points' as const })), assignments }).map(p => [p.section, p.field ?? p.assignment, !!p.missing]);
  expect(at(['Tests', 'tests '], [50, 50])).toEqual([[1, 'name', false]]); expect(at(['A', ''], [50, NaN])).toEqual([[1, 'name', true], [1, 'weight', false]]);
  expect(at(['A', 'B'], [50, 40])).toEqual([[undefined, 'total', false]]); expect(at(['A'], [100], { hw1: { section: 'B' } })).toEqual([[undefined, 'hw1', true]]); expect(at(['A'], [100])).toEqual([]);
});

it("a student's own choices follow the assignment, and go to the trash with it", () => {
  const f = setChoice(setChoice(withAssignment(weighted, 't1', 'Tests'), '001', 'hw1', { grade: 85 }), '002', 't1', { dropped: true }); expect(validateRules(JSON.parse(JSON.stringify(f)))).toEqual(f);
  expect(renameInRules(f, 'hw1', 'hw 1')).toMatchObject({ assignments: { 'hw 1': { section: 'Homework' } }, students: { '001': { 'hw 1': { grade: 85 } }, '002': { t1: { dropped: true } } } });
  const only = (_id: string, a: string) => a === 'hw1', gone = withoutAssignment(f, 'hw1'), kept = pickChoices(f, only); expect(gone.students).toEqual({ '002': { t1: { dropped: true } } }); expect(validateRules(gone)).toBe(gone);
  expect(withChoices(gone, kept)).toEqual(gone); expect(withChoices(withAssignment(gone, 'hw1', 'Homework'), kept).students).toEqual(f.students); // only for assignments that are there
  expect('students' in setChoice(setChoice(f, '001', 'hw1', null), '002', 't1', null)).toBe(false); expect(withoutChoices(weighted, () => true)).toEqual(weighted);
  expect(() => setChoice(f, '001', 'gone', { dropped: true })).toThrow(/Pick a section/); for (const grade of [NaN, -1, '85' as any]) expect(() => setChoice(f, '001', 'hw1', { grade })).toThrow(/Use a grade/);
  for (const students of [{ '001': { gone: { dropped: true } } }, { '001': { hw1: { dropped: false } } }, { '001': { hw1: {} } }, { '001': { hw1: { dropped: true, grade: 5 } } }]) expect(() => validateRules({ ...f, students })).toThrow(/student 001/);
});
it('checks drop lowest and the late penalty', () => {
  const drop = (dropLowest: number) => formatProblems({ ...weighted, sections: [weighted.sections[0], { ...weighted.sections[1], dropLowest }] }).map(p => [p.section, p.field]);
  expect(drop(1)).toEqual([]); for (const n of [0, -1, 1.5, NaN]) expect(drop(n)).toEqual([[1, 'dropLowest']]); expect(() => validateRules({ ...weighted, assignments: { hw1: { section: 'Homework', latePenalty: 101 } } })).toThrow(/Invalid gradebook rules/);
});
it('the file says which format it is, and a newer one is recognized', () => {
  const file = JSON.parse(JSON.stringify(rulesToFile(weighted))); expect(Object.keys(file)[0]).toBe('version'); expect(file.version).toBe(FORMAT_VERSION); expect(rulesFromFile(file)).toEqual(weighted);
  expect([FORMAT_VERSION, '0.3.9'].map(needsRelease)).toEqual([null, null]); expect(['0.4.1', '0.10.0', '1.0.0'].map(needsRelease)).toEqual(['0.4.1', '0.10.0', '1.0.0']); for (const bad of ['2', '0.3', '']) expect(() => needsRelease(bad)).toThrow(/version/);
});
it('a new assignment starts with the values all the others share', () => {
  const f = (...rules: object[]) => sharedByAll({ ...weighted, assignments: Object.fromEntries(rules.map((r, i) => [`a${i}`, { section: 'Homework', ...r }])) }), both = { missingAs: 0, latePenalty: 10 };
  expect(f(both)).toEqual(both); expect(f(both, both)).toEqual(both); expect(f(both, { ...both, latePenalty: 20 })).toEqual({ missingAs: 0 }); expect(f(both, {})).toEqual({}); expect(f({}, both)).toEqual({}); expect(f({}, {})).toEqual({}); expect(f()).toEqual({});
});
it('keeps due dates by class, and checks real calendar dates', () => {
  for (const date of ['2028-02-29', '2026-12-31', '0001-01-01']) expect(validDueDate(date)).toBe(true);
  for (const date of ['2026-02-29', '2026-04-31', '2026-13-01', '2026-2-03', '', null]) expect(validDueDate(date)).toBe(false);
  const dated = setDue(setDue(weighted, 'hw1', 'A', '2027-01-09'), 'hw1', 'B', '2027-01-10');
  expect(validateRules(JSON.parse(JSON.stringify(dated)))).toEqual(dated); expect(pickDue(dated, 'A')).toEqual({ hw1: '2027-01-09' });
  expect(renameInRules(dated, 'hw1', 'hw 1').assignments['hw 1'].due).toEqual(dated.assignments.hw1.due);
  expect(pickDue(renameClassInRules(dated, 'A', 'C'), 'C')).toEqual({ hw1: '2027-01-09' }); expect(() => renameClassInRules(dated, 'A', 'B')).toThrow(/already exist/);
  expect(withDue(withoutDue(dated, 'A'), 'A', pickDue(dated, 'A'))).toEqual(dated);
  expect(setDue(setDue(dated, 'hw1', 'A', null), 'hw1', 'B', null).assignments.hw1).toEqual({ section: 'Homework' });
  for (const date of ['2026-02-29', 'tomorrow']) expect(() => setDue(weighted, 'hw1', 'A', date)).toThrow(/real date/);
  expect(() => validateRules({ ...weighted, assignments: { hw1: { section: 'Homework', due: { A: 'not a date' } } } })).toThrow(/Invalid gradebook rules/);
  expect(() => setDue(weighted, 'gone', 'A', '2027-01-09')).toThrow(/Unknown assignment/);
});

import { describe, it, expect } from 'vitest';
import { addAssignment, applyKey, emptyBook, flagGraded, linkClass, markSubmitted, upsertGrade } from '../src/core/courseGradebook';
import { buildGradebook, finalPercent, sectionPercent } from '../src/core/finalGrades';
import { setChoice, setCurve, totalPoints, type Combine, type GradebookRules } from '../src/core/gradebookRules';

const q = (id: string) => ({ id, page: 1, region: { x: 0, y: 0, width: 0.5, height: 0.5 } });
const kids = [{ student_id: '01', name: 'Ann' }, { student_id: '02', name: 'Bob' }];
// Each assignment is one question worth `max`; scores are Ann's, undefined meaning nothing handed in.
function course(work: Record<string, { max: number; score?: number; section: string }>, sections: [string, number, Combine][]) {
  const book = emptyBook(), format: GradebookRules = { sections: sections.map(([name, weight, combine]) => ({ name, weight, combine })), assignments: {} };
  for (const [name, w] of Object.entries(work)) {
    const key = { maxPoints: { q1: w.max } }; addAssignment(book, name, [q('q1')], key); linkClass(book, name, 'a1', kids); format.assignments[name] = { section: w.section };
    if (w.score !== undefined) upsertGrade(book, 'a1', '01', name, { q1: String(w.score) }, [q('q1')], key);
  }
  return { book, format, view: (f: GradebookRules | null = format, handedIn = (_c: string, id: string, a: string) => id === '01' && work[a].score !== undefined) => buildGradebook(markSubmitted(book, handedIn), f, [{ name: 'a1', entries: kids }]) };
}
const HW_TESTS: [string, number, Combine][] = [['Homework', 40, 'percentages'], ['Tests', 60, 'percentages']];

describe('final grades', () => {
  it("Worked example: homework 50 and 100 out of 100, test 10 out of 20, at 40/60", () => {
    const ann = course({ hw1: { max: 100, score: 50, section: 'Homework' }, hw2: { max: 100, score: 100, section: 'Homework' }, t1: { max: 20, score: 10, section: 'Tests' } }, HW_TESTS).view().students[0];
    expect(ann.sections.map(s => s.percent)).toEqual([75, 50]); expect(ann.final).toBeCloseTo(60);
  });
  it('5/10 and 100/100 give 75% by percentages and 95.5% by points', () => {
    const work = [{ earned: 5, max: 10 }, { earned: 100, max: 100 }];
    expect(sectionPercent({ name: 'x', weight: 100, combine: 'percentages' }, work)).toBe(75); expect(sectionPercent({ name: 'x', weight: 100, combine: 'points' }, work)).toBeCloseTo(95.4545);
  });
  it('total points: points earned out of points possible', () => {
    const c = course({ a: { max: 58, score: 14, section: '' }, b: { max: 10, score: 8, section: '' } }, []); expect(c.view(totalPoints(['a', 'b'])).students[0].final).toBeCloseTo(22 / 68 * 100);
  });
  it('a section with nothing counted is left out and the rest scale up', () => {
    expect(finalPercent([{ name: 'h', weight: 40, percent: 75 }, { name: 't', weight: 60, percent: null }])).toBe(75); expect(finalPercent([{ name: 'h', weight: 40, percent: null }])).toBeNull();
    expect(finalPercent([{ name: 'a', weight: 20, percent: 100 }, { name: 'b', weight: 30, percent: 50 }, { name: 'c', weight: 50, percent: null }])).toBeCloseTo(70);
  });
  it('missing work is left out until a rule says what it counts as; a PDF overrides the rule', () => {
    const c = course({ hw1: { max: 10, score: 8, section: 'Homework' }, hw2: { max: 20, section: 'Homework' } }, HW_TESTS), ann = (f = c.format) => c.view(f).students[0];
    expect(ann().scores.hw2).toMatchObject({ status: 'Missing', counts: null }); expect(ann().final).toBeCloseTo(80);
    const as = (missingAs: number) => ({ ...c.format, assignments: { ...c.format.assignments, hw2: { section: 'Homework', missingAs } } });
    expect(ann(as(0)).final).toBeCloseTo(40); expect(ann(as(50)).final).toBeCloseTo(65);
    const later = c.view(as(0), () => true).students[0]; expect(later.scores.hw2).toMatchObject({ status: 'Not graded', counts: null }); expect(later.final).toBeCloseTo(80);
  });
  it('leaves out rechecks, partly graded work and unfinished keys', () => {
    const c = course({ hw1: { max: 10, score: 8, section: 'Homework' }, hw2: { max: 10, score: 1, section: 'Homework' } }, HW_TESTS), ann = () => c.view().students[0];
    flagGraded(c.book, 'hw2'); expect(ann().scores.hw2.status).toBe('Recheck'); expect(ann().final).toBeCloseTo(80);
    applyKey(c.book, 'hw1', [q('q1'), q('q2')], { maxPoints: { q1: 10, q2: 5 } }); expect(ann().scores.hw1).toMatchObject({ status: 'Partly graded', done: 1, counts: null }); expect(ann().final).toBeNull();
    applyKey(c.book, 'hw1', [q('q1')], { maxPoints: {} }); expect(c.view().assignments[0].max).toBeNull(); expect(ann().scores.hw1.counts).toBeNull();
  });
  it('groups assignments by section, in the order of the sections', () => {
    const c = course({ a: { max: 10, section: 'Tests' }, hw10: { max: 10, section: 'Homework' }, hw2: { max: 10, section: 'Homework' } }, HW_TESTS); expect(c.view().assignments.map(a => a.name)).toEqual(['hw2', 'hw10', 'a']);
    const { a: _, ...rest } = c.format.assignments; expect(c.view({ ...c.format, assignments: { hw10: rest.hw10 } }).assignments.map(a => a.name)).toEqual(['hw10', 'a', 'hw2']); expect(c.view(null).sections).toEqual([]);
  });
  it('says why there is no final grade, and keeps showing scores', () => {
    const c = course({ hw1: { max: 10, score: 8, section: 'Homework' } }, HW_TESTS);
    expect(c.view(null)).toMatchObject({ problem: 'Choose how final grades are worked out.' }); const v = c.view({ ...c.format, assignments: {} }); expect(v.problem).toBe('Pick a section for hw1.'); expect(v.students[0].final).toBeNull(); expect(v.students[0].scores.hw1.earned).toBe(8);
  });
  it('counts students who have grades but left the class list', () => {
    const c = course({ hw1: { max: 10, score: 8, section: 'Homework' } }, HW_TESTS); const v = buildGradebook(c.book, c.format, [{ name: 'a1', entries: [kids[1], { student_id: '09', name: 'new' }] }]);
    expect(v.former).toBe(1); expect(v.students.map(s => s.scores.hw1.status)).toEqual(['Missing', 'N/A']);
  });
});

it('work that is N/A is left out completely, even when missing work counts as 0', () => {
  const none = { present: false, points: {}, recheck: [], submitted: false, late: false };
  for (const combine of ['points', 'percentages'] as Combine[]) {
    const c = course({ hw1: { max: 10, score: 8, section: 'Homework' }, hw2: { max: 10, section: 'Homework' }, t1: { max: 20, score: 10, section: 'Tests' } }, [['Homework', 40, combine], ['Tests', 60, combine]]);
    c.format.assignments.hw2.missingAs = 0; const ann = () => c.view(c.format, (_c, id, a) => id === '01' && a !== 'hw2' && c.book.rows[0].segments[a].present).students[0];
    expect(ann().scores.hw2.status).toBe('Missing'); expect(ann().sections[0].percent).toBe(40); // 8 out of 20: missing counts here
    c.book.rows.find(r => r.student_id === '01')!.segments.hw2 = none; // N/A
    expect(ann().scores.hw2.status).toBe('N/A'); expect(ann().sections[0].percent).toBe(80); expect(ann().final).toBeCloseTo(0.4 * 80 + 0.6 * 50); // 8 out of 10
    c.book.rows.find(r => r.student_id === '01')!.segments.hw1 = none; expect(ann().sections[0].percent).toBeNull(); expect(ann().final).toBeCloseTo(50); // a section with only N/A drops out
  }
});

describe('how one score counts', () => {
  const two = () => course({ hw1: { max: 10, score: 8, section: 'Homework' }, hw2: { max: 20, score: 10, section: 'Homework' }, hw3: { max: 10, section: 'Homework' }, t1: { max: 20, score: 10, section: 'Tests' } }, HW_TESTS);
  const late = (c: ReturnType<typeof two>, a: string, i = 0) => { c.book.rows[i].segments[a].late = true; };
  it('a late penalty takes percentage points off, only once the work is in', () => {
    const c = two(), ann = () => c.view().students[0]; c.format.assignments.hw1.latePenalty = 10; expect(ann().sections[0].percent).toBe(65); // not late
    late(c, 'hw1'); expect(ann().scores.hw1).toMatchObject({ earned: 8, percent: 70 }); expect(ann().sections[0].percent).toBeCloseTo(60);
    late(c, 'hw3'); Object.assign(c.format.assignments.hw3, { latePenalty: 10 }); expect(ann().scores.hw3).toMatchObject({ status: 'Missing', late: true, counts: null }); c.format.assignments.hw3.missingAs = 50; expect(ann().scores.hw3.percent).toBe(50); // the missing rule, no penalty
    c.format.assignments.hw1.latePenalty = 95; expect(ann().scores.hw1.percent).toBe(0);
  });
  it('comes after the curve, and changes nobody else', () => {
    const c = two(), k = c.book.defs.hw1; upsertGrade(c.book, 'a1', '02', 'hw1', { q1: '6' }, k.questions, k.key); const f = setCurve(c.format, 'hw1', { kind: 'topAdd' }), got = () => c.view(f).students.map(s => s.scores.hw1.percent);
    expect(got()).toEqual([100, 80]); f.assignments.hw1.latePenalty = 10; late(c, 'hw1'); expect(got()).toEqual([90, 80]);
    expect(c.view(setChoice(f, '01', 'hw1', { grade: 20 })).students.map(s => s.scores.hw1.percent)).toEqual([20, 80]); expect(c.view(setChoice(f, '01', 'hw1', { dropped: true })).students.map(s => s.scores.hw1.counts?.earned)).toEqual([undefined, 8]);
  });
  it('a grade set by hand is used as typed, also for missing work, and shows what it replaced', () => {
    const c = two(); c.format.assignments.hw1.latePenalty = 10; late(c, 'hw1'); const s = c.view(setChoice(setChoice(c.format, '01', 'hw1', { grade: 92.5 }), '01', 'hw3', { grade: 0 })).students[0];
    expect(s.scores.hw1).toMatchObject({ earned: 8, worked: 70, percent: 92.5 }); expect(s.scores.hw3).toMatchObject({ status: 'Missing', worked: null, percent: 0 }); expect(s.sections[0].percent).toBeCloseTo((92.5 + 50 + 0) / 3);
  });
  it('dropped work is left out like N/A, and the points stay', () => {
    const c = two(), s = c.view(setChoice(c.format, '01', 'hw2', { dropped: true })).students[0]; expect(s.scores.hw2).toMatchObject({ earned: 10, percent: 50, dropped: 'teacher', counts: null }); expect(s.sections[0].percent).toBe(80);
    expect(c.view(setChoice(c.format, '01', 't1', { dropped: true })).students[0].final).toBe(65);
  });
  it('drops the lowest in a section after everything else, but never the last one', () => {
    const c = two(), hw = c.format.sections[0], ann = (f = c.format) => c.view(f).students[0], out = (s = ann()) => Object.keys(s.scores).filter(a => s.scores[a].dropped === 'lowest');
    hw.dropLowest = 1; expect(out()).toEqual(['hw2']); expect(ann().sections[0].percent).toBe(80); expect(ann().sections[1].percent).toBe(50); // tests aren't touched
    c.format.assignments.hw3.missingAs = 0; expect(out()).toEqual(['hw3']); hw.dropLowest = 9; expect(out().sort()).toEqual(['hw2', 'hw3']);
    hw.dropLowest = 1; expect(out(ann(setChoice(c.format, '01', 'hw3', { grade: 60 })))).toEqual(['hw2']); expect(out(ann(setChoice(c.format, '01', 'hw3', { dropped: true })))).toEqual(['hw2']);
    expect(out(c.view().students[1])).toEqual([]); // Bob has a single missing 0 in there
  });
});

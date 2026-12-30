// How a course's scores count: contents of <course>/gradebook_rules.json, shared by every class in the course.
// Final grade = each section's percentage times its weight. Total points grading is one section at 100%, added up by points.
// Also holds what the teacher decided for one student's assignment. It never changes scores; gradebook.csv stays the record of what happened.
import { curveProblem, type Curve } from './curve';

// The release that last changed the format of a course's files, gradebook.csv included. Not the release that saved them,
// or two releases with the same format would refuse each other's courses.
export const FORMAT_VERSION = '0.4.0';
export type Combine = 'percentages' | 'points'; // average each assignment's percentage, or points earned out of points possible
export interface Section { name: string; weight: number; combine: Combine; dropLowest?: number } // dropLowest: how many of each student's lowest scores to leave out
export interface AssignmentRule { section: string; missingAs?: number; latePenalty?: number; curve?: Curve; due?: Record<string, string> } // due: class name -> YYYY-MM-DD; informational, not part of scoring. missingAs: percent that missing work counts as. latePenalty: percentage points taken off late work
export type Choice = { dropped: true } | { grade: number }; // grade: a percent that replaces the one worked out
export type Choices = Record<string, Record<string, Choice>>; // by student ID, which is unique in a course, then assignment
export interface GradebookRules { sections: Section[]; assignments: Record<string, AssignmentRule>; finalCurve?: Curve; students?: Choices }

const ALL_WORK: Section = { name: 'All work', weight: 100, combine: 'points' };
export const totalPoints = (assignments: string[], old?: GradebookRules | null): GradebookRules => ({ ...old, sections: [{ ...ALL_WORK }], assignments: Object.fromEntries(assignments.map(a => [a, { ...old?.assignments[a], section: ALL_WORK.name }])) });
export const isTotalPoints = (f: GradebookRules): boolean => f.sections.length === 1 && f.sections[0].combine === 'points';

// The first thing wrong with a format, in words for the teacher, or null.
// What's wrong with a format, and where: a section by its position, or an assignment. `missing` means not filled in yet, rather than wrong.
export interface FormatProblem { message: string; missing?: boolean; section?: number; field?: 'name' | 'weight' | 'total' | 'dropLowest'; assignment?: string }
export function formatProblems(f: GradebookRules): FormatProblem[] {
  if (!f.sections.length) return [{ message: 'Add at least one section.', missing: true }];
  const out: FormatProblem[] = [], seen = new Set<string>();
  f.sections.forEach((s, section) => {
    const name = s.name.trim();
    if (!name) out.push({ section, field: 'name', missing: true, message: 'Every section needs a name.' });
    else if (seen.has(name.toLowerCase())) out.push({ section, field: 'name', message: `Two sections are named ${name}.` });
    seen.add(name.toLowerCase());
    if (!Number.isFinite(s.weight) || s.weight <= 0) out.push({ section, field: 'weight', message: `${name || 'Every section'} needs a weight above 0.` });
    if (s.dropLowest !== undefined && !(Number.isInteger(s.dropLowest) && s.dropLowest > 0)) out.push({ section, field: 'dropLowest', message: 'Use a whole number, or leave it blank.' });
  });
  const total = f.sections.reduce((sum, s) => sum + s.weight, 0);
  if (!out.some(p => p.field === 'weight') && Math.abs(total - 100) > 0.011) out.push({ field: 'total', message: `Weights add up to ${Math.round(total * 100) / 100}%, not 100%.` }); // lets three sections at 33.33 through
  for (const [assignment, a] of Object.entries(f.assignments)) if (!f.sections.some(s => s.name === a.section)) out.push({ assignment, missing: true, message: `Pick a section for ${assignment}.` });
  return out;
}
export const formatProblem = (f: GradebookRules): string | null => formatProblems(f)[0]?.message ?? null;
// Assignments in name order (hw2 before hw10), or grouped by section in the order of the sections. Ones without a section go last.
export function sortAssignments(names: string[], f: GradebookRules | null, by: 'name' | 'section'): string[] {
  const place = (a: string) => { const i = f ? f.sections.findIndex(s => s.name === f.assignments[a]?.section) : -1; return i < 0 ? Infinity : i; };
  return [...names].sort((a, b) => (by === 'section' && place(a) !== place(b) ? place(a) - place(b) : a.localeCompare(b, 'en', { numeric: true })));
}
export const validPercent = (n: unknown): boolean => typeof n === 'number' && n >= 0 && n <= 100;
export function validDueDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value); if (!m) return false;
  const [year, month, day] = m.slice(1).map(Number), leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return month >= 1 && month <= 12 && day >= 1 && day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}
const validDue = (due: unknown): boolean => due === undefined || !!due && typeof due === 'object' && !Array.isArray(due) && Object.entries(due).every(([name, date]) => !!name && validDueDate(date));
const validChoice = (c: Choice): boolean => !!c && typeof c === 'object' && Object.keys(c).length === 1 && ('dropped' in c ? c.dropped === true : Number.isFinite(c.grade) && c.grade >= 0);
const validCurve = (c: Curve | undefined): boolean => c === undefined || !!c && !curveProblem(c);
export function validateRules(doc: unknown): GradebookRules {
  const d = doc as GradebookRules | null;
  const isSection = (s: Section) => !!s && typeof s.name === 'string' && typeof s.weight === 'number' && (s.combine === 'percentages' || s.combine === 'points');
  if (!d || !Array.isArray(d.sections) || !d.sections.every(isSection) || !d.assignments || typeof d.assignments !== 'object' || !Object.values(d.assignments).every(a => typeof a?.section === 'string' && [a.missingAs, a.latePenalty].every(n => n === undefined || validPercent(n)) && validCurve(a.curve) && validDue(a.due)) || !validCurve(d.finalCurve))
    throw new Error('Invalid gradebook rules: expected { sections: [{ name, weight, combine }], assignments: { name: { section, missingAs?, latePenalty?, curve?, due? } }, finalCurve?, students? }.');
  for (const [id, choices] of Object.entries(d.students ?? {})) for (const [a, c] of Object.entries(choices)) if (!d.assignments[a] || !validChoice(c)) throw new Error(`Invalid gradebook rules: the entry for student ${id} and ${a}.`);
  const problem = formatProblem(d); if (problem) throw new Error(`Invalid gradebook rules: ${problem}`);
  return d;
}

// The release needed to open a course with this version, or null if this one can.
export function needsRelease(version: string): string | null {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Invalid gradebook rules: version ${JSON.stringify(version)}.`);
  return version.localeCompare(FORMAT_VERSION, 'en', { numeric: true }) > 0 ? version : null;
}
export function rulesFromFile(doc: unknown): GradebookRules { const { version: _, ...rules } = validateRules(doc) as GradebookRules & { version?: number }; return rules; }
export const rulesToFile = (rules: GradebookRules) => ({ version: FORMAT_VERSION, ...validateRules(rules) });

// Without a choice to make, a new assignment goes in the only section.
export function withAssignment(f: GradebookRules, assignment: string, section?: string, rest: Omit<AssignmentRule, 'section'> = {}): GradebookRules {
  const name = f.sections.length === 1 ? f.sections[0].name : section;
  if (!name || !f.sections.some(s => s.name === name)) throw new Error(`Pick a section for ${assignment}: ${f.sections.map(s => s.name).join(', ')}.`);
  return { ...f, assignments: { ...f.assignments, [assignment]: { ...rest, section: name } } };
}
// What a new assignment starts with: the missing rule and late penalty, each only if every assignment has the same one. That's when Grade settings shows it as one value for all.
export function sharedByAll(f: GradebookRules): Pick<AssignmentRule, 'missingAs' | 'latePenalty'> {
  const all = Object.values(f.assignments), same = (k: 'missingAs' | 'latePenalty') => all[0]?.[k] !== undefined && all.every(a => a[k] === all[0][k]) ? { [k]: all[0][k] } : {};
  return { ...same('missingAs'), ...same('latePenalty') };
}
export function withoutAssignment(f: GradebookRules, assignment: string): GradebookRules {
  const { [assignment]: _, ...assignments } = f.assignments; return withoutChoices({ ...f, assignments }, (_id, a) => a === assignment);
}
// Due dates are course metadata, not scoring rules. date: null removes the class's date.
export function setDue(f: GradebookRules, assignment: string, className: string, date: string | null): GradebookRules {
  const rule = f.assignments[assignment]; if (!rule) throw new Error(`Unknown assignment: ${assignment}`);
  if (!className) throw new Error('A due date needs a class.');
  if (date !== null && !validDueDate(date)) throw new Error(`Use a real date like 2027-01-09, not ${JSON.stringify(date)}.`);
  const { due: old, ...rest } = rule, due = { ...old };
  if (date === null) delete due[className]; else due[className] = date;
  return { ...f, assignments: { ...f.assignments, [assignment]: Object.keys(due).length ? { ...rest, due } : rest } };
}
export function pickDue(f: GradebookRules, className: string): Record<string, string> {
  return Object.fromEntries(Object.entries(f.assignments).flatMap(([a, r]) => r.due?.[className] === undefined ? [] : [[a, r.due[className]]]));
}
export function withoutDue(f: GradebookRules, className: string): GradebookRules {
  if (!Object.values(f.assignments).some(r => r.due?.[className] !== undefined)) return f;
  return { ...f, assignments: Object.fromEntries(Object.entries(f.assignments).map(([a, r]) => {
    if (r.due?.[className] === undefined) return [a, r];
    const { due: old, ...rest } = r, { [className]: _, ...due } = old!;
    return [a, Object.keys(due).length ? { ...rest, due } : rest];
  })) };
}
export function withDue(f: GradebookRules, className: string, dates: Record<string, string>): GradebookRules {
  return Object.entries(dates).reduce((all, [a, date]) => all.assignments[a] ? setDue(all, a, className, date) : all, f);
}
export function renameClassInRules(f: GradebookRules, from: string, to: string): GradebookRules {
  if (!Object.values(f.assignments).some(r => r.due?.[from] !== undefined)) return f;
  if (Object.values(f.assignments).some(r => r.due?.[to] !== undefined)) throw new Error(`Due dates already exist for class ${to}.`);
  return { ...f, assignments: Object.fromEntries(Object.entries(f.assignments).map(([a, r]) => {
    if (r.due?.[from] === undefined) return [a, r];
    const { [from]: date, ...others } = r.due; return [a, { ...r, due: { ...others, [to]: date } }];
  })) };
}
export function renameInRules(f: GradebookRules, from: string, to: string): GradebookRules {
  const name = <T>(all: Record<string, T>) => Object.fromEntries(Object.entries(all).map(([a, x]) => [a === from ? to : a, x]));
  return { ...f, assignments: name(f.assignments), ...(f.students && { students: Object.fromEntries(Object.entries(f.students).map(([id, c]) => [id, name(c)])) }) };
}
// choice: null goes back to the grade that's worked out.
export function setChoice(f: GradebookRules, student_id: string, assignment: string, choice: Choice | null): GradebookRules {
  if (!f.assignments[assignment]) throw new Error(`Pick a section for ${assignment} first.`);
  if (!choice) return withoutChoices(f, (id, a) => id === student_id && a === assignment);
  if (!validChoice(choice)) throw new Error('Use a grade like 85 or 92.5.');
  return { ...f, students: { ...f.students, [student_id]: { ...f.students?.[student_id], [assignment]: choice } } };
}
// The choices that match, and the rules without them.
export function pickChoices(f: GradebookRules, matches: (student_id: string, assignment: string) => boolean): Choices {
  return Object.fromEntries(Object.entries(f.students ?? {}).map(([id, all]) => [id, Object.fromEntries(Object.entries(all).filter(([a]) => matches(id, a)))]).filter(([, all]) => Object.keys(all).length));
}
export function withoutChoices(f: GradebookRules, matches: (student_id: string, assignment: string) => boolean): GradebookRules {
  const { students: _, ...rest } = f, students = pickChoices(f, (id, a) => !matches(id, a)); return Object.keys(students).length ? { ...rest, students } : rest;
}
// Puts back what pickChoices() took out, for assignments the course still has.
export function withChoices(f: GradebookRules, choices: Choices): GradebookRules {
  return Object.entries(choices).reduce((all, [id, c]) => Object.entries(c).reduce((x, [a, choice]) => x.assignments[a] ? setChoice(x, id, a, choice) : x, all), f);
}
// assignment: null for the curve on final grades. curve: null removes it.
export function setCurve(f: GradebookRules, assignment: string | null, curve: Curve | null): GradebookRules {
  const problem = curve && curveProblem(curve); if (problem) throw new Error(problem);
  if (assignment === null) { const { finalCurve: _, ...rest } = f; return curve ? { ...rest, finalCurve: curve } : rest; }
  if (!f.assignments[assignment]) throw new Error(`Pick a section for ${assignment} first.`);
  const { curve: _, ...rule } = f.assignments[assignment]; return { ...f, assignments: { ...f.assignments, [assignment]: curve ? { ...rule, curve } : rule } };
}

// How a course's final grade is worked out: contents of <course>/grade_format.json, shared by every class in the course.
// Final grade = each section's percentage times its weight. Total points grading is one section at 100%, added up by points.
// It never changes scores; gradebook.csv stays the record of what was graded.
import { curveProblem, type Curve } from './curve';

export type Combine = 'percentages' | 'points'; // average each assignment's percentage, or points earned out of points possible
export interface Section { name: string; weight: number; combine: Combine }
export interface AssignmentRule { section: string; missingAs?: number; curve?: Curve } // missingAs: percent that missing work counts as; left out means it doesn't count
export interface GradeFormat { sections: Section[]; assignments: Record<string, AssignmentRule>; finalCurve?: Curve }

const ALL_WORK: Section = { name: 'All work', weight: 100, combine: 'points' };
export const totalPoints = (assignments: string[], old?: GradeFormat | null): GradeFormat => ({ ...old, sections: [{ ...ALL_WORK }], assignments: Object.fromEntries(assignments.map(a => [a, { ...old?.assignments[a], section: ALL_WORK.name }])) });
export const isTotalPoints = (f: GradeFormat): boolean => f.sections.length === 1 && f.sections[0].combine === 'points';

// The first thing wrong with a format, in words for the teacher, or null.
// What's wrong with a format, and where: a section by its position, or an assignment. `missing` means not filled in yet, rather than wrong.
export interface FormatProblem { message: string; missing?: boolean; section?: number; field?: 'name' | 'weight' | 'total'; assignment?: string }
export function formatProblems(f: GradeFormat): FormatProblem[] {
  if (!f.sections.length) return [{ message: 'Add at least one section.', missing: true }];
  const out: FormatProblem[] = [], seen = new Set<string>();
  f.sections.forEach((s, section) => {
    const name = s.name.trim();
    if (!name) out.push({ section, field: 'name', missing: true, message: 'Every section needs a name.' });
    else if (seen.has(name.toLowerCase())) out.push({ section, field: 'name', message: `Two sections are named ${name}.` });
    seen.add(name.toLowerCase());
    if (!Number.isFinite(s.weight) || s.weight <= 0) out.push({ section, field: 'weight', message: `${name || 'Every section'} needs a weight above 0.` });
  });
  const total = f.sections.reduce((sum, s) => sum + s.weight, 0);
  if (!out.some(p => p.field === 'weight') && Math.abs(total - 100) > 0.011) out.push({ field: 'total', message: `Weights add up to ${Math.round(total * 100) / 100}%, not 100%.` }); // lets three sections at 33.33 through
  for (const [assignment, a] of Object.entries(f.assignments)) if (!f.sections.some(s => s.name === a.section)) out.push({ assignment, missing: true, message: `Pick a section for ${assignment}.` });
  return out;
}
export const formatProblem = (f: GradeFormat): string | null => formatProblems(f)[0]?.message ?? null;
// Assignments in name order (hw2 before hw10), or grouped by section in the order of the sections. Ones without a section go last.
export function sortAssignments(names: string[], f: GradeFormat | null, by: 'name' | 'section'): string[] {
  const place = (a: string) => { const i = f ? f.sections.findIndex(s => s.name === f.assignments[a]?.section) : -1; return i < 0 ? Infinity : i; };
  return [...names].sort((a, b) => (by === 'section' && place(a) !== place(b) ? place(a) - place(b) : a.localeCompare(b, 'en', { numeric: true })));
}
export const validMissingAs = (n: unknown): boolean => typeof n === 'number' && n >= 0 && n <= 100;
const validCurve = (c: Curve | undefined): boolean => c === undefined || !!c && !curveProblem(c);
export function validateGradeFormat(doc: unknown): GradeFormat {
  const d = doc as GradeFormat | null;
  const isSection = (s: Section) => !!s && typeof s.name === 'string' && typeof s.weight === 'number' && (s.combine === 'percentages' || s.combine === 'points');
  if (!d || !Array.isArray(d.sections) || !d.sections.every(isSection) || !d.assignments || typeof d.assignments !== 'object' || !Object.values(d.assignments).every(a => typeof a?.section === 'string' && (a.missingAs === undefined || validMissingAs(a.missingAs)) && validCurve(a.curve)) || !validCurve(d.finalCurve))
    throw new Error('Invalid grade format: expected { sections: [{ name, weight, combine }], assignments: { name: { section, missingAs?, curve? } }, finalCurve? }.');
  const problem = formatProblem(d); if (problem) throw new Error(`Invalid grade format: ${problem}`);
  return d;
}

// Without a choice to make, a new assignment goes in the only section.
export function withAssignment(f: GradeFormat, assignment: string, section?: string, rest: Omit<AssignmentRule, 'section'> = {}): GradeFormat {
  const name = f.sections.length === 1 ? f.sections[0].name : section;
  if (!name || !f.sections.some(s => s.name === name)) throw new Error(`Pick a section for ${assignment}: ${f.sections.map(s => s.name).join(', ')}.`);
  return { ...f, assignments: { ...f.assignments, [assignment]: { ...rest, section: name } } };
}
export function withoutAssignment(f: GradeFormat, assignment: string): GradeFormat {
  const { [assignment]: _, ...assignments } = f.assignments; return { ...f, assignments };
}
// assignment: null for the curve on final grades. curve: null removes it.
export function setCurve(f: GradeFormat, assignment: string | null, curve: Curve | null): GradeFormat {
  const problem = curve && curveProblem(curve); if (problem) throw new Error(problem);
  if (assignment === null) { const { finalCurve: _, ...rest } = f; return curve ? { ...rest, finalCurve: curve } : rest; }
  if (!f.assignments[assignment]) throw new Error(`Pick a section for ${assignment} first.`);
  const { curve: _, ...rule } = f.assignments[assignment]; return { ...f, assignments: { ...f.assignments, [assignment]: curve ? { ...rule, curve } : rule } };
}

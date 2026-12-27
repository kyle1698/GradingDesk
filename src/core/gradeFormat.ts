// How a course's final grade is worked out: contents of <course>/grade_format.json, shared by every class in the course.
// Final grade = each section's percentage times its weight. Total points grading is one section at 100%, added up by points.
// It never changes scores; gradebook.csv stays the record of what was graded.
export type Combine = 'percentages' | 'points'; // average each assignment's percentage, or points earned out of points possible
export interface Section { name: string; weight: number; combine: Combine }
export interface AssignmentRule { section: string; missingAs?: number } // missingAs: percent that missing work counts as; left out means it doesn't count
export interface GradeFormat { sections: Section[]; assignments: Record<string, AssignmentRule> }

const ALL_WORK: Section = { name: 'All work', weight: 100, combine: 'points' };
export const totalPoints = (assignments: string[], old?: GradeFormat | null): GradeFormat => ({ sections: [{ ...ALL_WORK }], assignments: Object.fromEntries(assignments.map(a => [a, { ...old?.assignments[a], section: ALL_WORK.name }])) });
export const isTotalPoints = (f: GradeFormat): boolean => f.sections.length === 1 && f.sections[0].combine === 'points';

// The first thing wrong with a format, in words for the teacher, or null.
export function formatProblem(f: GradeFormat): string | null {
  if (!f.sections.length) return 'Add at least one section.';
  const seen = new Set<string>();
  for (const s of f.sections) {
    if (!s.name.trim()) return 'Every section needs a name.';
    if (seen.has(s.name.trim().toLowerCase())) return `Two sections are named ${s.name}.`;
    seen.add(s.name.trim().toLowerCase());
    if (!Number.isFinite(s.weight) || s.weight <= 0) return `${s.name} needs a weight above 0.`;
  }
  const total = f.sections.reduce((sum, s) => sum + s.weight, 0);
  if (Math.abs(total - 100) > 0.011) return `Weights add up to ${Math.round(total * 100) / 100}%, not 100%.`; // lets three sections at 33.33 through
  const lost = Object.entries(f.assignments).find(([, a]) => !f.sections.some(s => s.name === a.section));
  return lost ? `Pick a section for ${lost[0]}.` : null;
}
export const validMissingAs = (n: unknown): boolean => typeof n === 'number' && n >= 0 && n <= 100;
export function validateGradeFormat(doc: unknown): GradeFormat {
  const d = doc as GradeFormat | null;
  const isSection = (s: Section) => !!s && typeof s.name === 'string' && typeof s.weight === 'number' && (s.combine === 'percentages' || s.combine === 'points');
  if (!d || !Array.isArray(d.sections) || !d.sections.every(isSection) || !d.assignments || typeof d.assignments !== 'object' || !Object.values(d.assignments).every(a => typeof a?.section === 'string' && (a.missingAs === undefined || validMissingAs(a.missingAs))))
    throw new Error('Invalid grade format: expected { sections: [{ name, weight, combine }], assignments: { name: { section, missingAs? } } }.');
  const problem = formatProblem(d); if (problem) throw new Error(`Invalid grade format: ${problem}`);
  return d;
}

// Without a choice to make, a new assignment goes in the only section.
export function withAssignment(f: GradeFormat, assignment: string, section?: string, missingAs?: number): GradeFormat {
  const name = f.sections.length === 1 ? f.sections[0].name : section;
  if (!name || !f.sections.some(s => s.name === name)) throw new Error(`Pick a section for ${assignment}: ${f.sections.map(s => s.name).join(', ')}.`);
  return { ...f, assignments: { ...f.assignments, [assignment]: { section: name, ...(missingAs === undefined ? {} : { missingAs }) } } };
}
export function withoutAssignment(f: GradeFormat, assignment: string): GradeFormat {
  const { [assignment]: _, ...assignments } = f.assignments; return { ...f, assignments };
}
// percent: what missing work counts as, or null to leave it out.
export function setMissing(f: GradeFormat, assignments: string[], percent: number | null): GradeFormat {
  if (percent !== null && !validMissingAs(percent)) throw new Error('Missing work can count as 0 to 100%.');
  const out = { ...f.assignments };
  for (const a of assignments) { if (!out[a]) throw new Error(`Pick a section for ${a} first.`); out[a] = { section: out[a].section, ...(percent === null ? {} : { missingAs: percent }) }; }
  return { ...f, assignments: out };
}

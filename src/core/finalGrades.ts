// Works out what the gradebook view shows: each student's scores, section percentages and final grade.
// Reads the graded points and the course's grade format; changes neither. Only finished work counts:
// anything ungraded, partly graded or waiting for a recheck is left out until it's done, unless the teacher sets its grade.
// Order: assignment curve, late penalty, a grade set by hand (which replaces both), drops, sections, final, curve on finals.
// Curves use the scores before penalties, so one student's lateness or edited grade never changes anyone else's.
import { gradedQuestions, pointsEarned, type CourseBook } from './courseGradebook';
import { questionsWithoutPoints } from './regions';
import { curveScores, type Curve } from './curve';
import { sortAssignments, type Choice, type GradebookRules, type Section } from './gradebookRules';
import type { ManifestEntry } from './types';

export type Status = 'N/A' | 'Missing' | 'Not graded' | 'Partly graded' | 'Recheck' | 'Graded';
export interface AssignmentInfo { name: string; section: string | null; missingAs: number | null; latePenalty: number | null; curve: Curve | null; questions: { id: string; max: number | null }[]; max: number | null } // max: null until the key is finished
export interface Score { status: Status; points: Record<string, string>; recheck: string[]; done: number; earned: number; curved: number | null; late: boolean; submitted: boolean; choice: Choice | null; worked: number | null; percent: number | null; dropped: 'teacher' | 'lowest' | null; counts: { earned: number; max: number } | null }
// curved: percent after the assignment's curve, null if it has none. worked: percent after the curve, late penalty and missing rule.
// percent: the same, or the grade set by hand. dropped: why it's left out anyway. counts: what goes into the final grade
export interface SectionGrade { name: string; weight: number; percent: number | null }
export interface StudentGrades { className: string; student_id: string; name: string; scores: Record<string, Score>; sections: SectionGrade[]; uncurved: number | null; final: number | null } // uncurved: the final before the curve on final grades
export interface GradebookView { sections: Section[]; assignments: AssignmentInfo[]; students: StudentGrades[]; problem: string | null; former: number; finalCurve: Curve | null } // problem: why there are no final grades. former: students with grades who left the class list

export const percentOf = (earned: number, max: number): number | null => max > 0 ? earned / max * 100 : null;
export const mean = (values: number[]): number | null => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;

export function sectionPercent(section: Section, counted: { earned: number; max: number }[]): number | null {
  if (section.combine === 'points') return percentOf(counted.reduce((s, c) => s + c.earned, 0), counted.reduce((s, c) => s + c.max, 0));
  return mean(counted.map(c => percentOf(c.earned, c.max)).filter(p => p !== null));
}
// A section with nothing counted yet is left out, and the other weights scale up to fill in.
export function finalPercent(sections: SectionGrade[]): number | null {
  const counted = sections.filter(s => s.percent !== null), weight = counted.reduce((sum, s) => sum + s.weight, 0);
  return weight ? counted.reduce((sum, s) => sum + s.percent! * s.weight, 0) / weight : null;
}

// A final made only of missing work isn't curved: a class that hasn't handed anything in would jump from 0% to 100%.
export const hasGradedWork = (s: StudentGrades): boolean => s.uncurved !== null && Object.values(s.scores).some(x => x.counts && (x.status === 'Graded' || !!x.choice));

export function buildGradebook(book: CourseBook, format: GradebookRules | null, classes: { name: string; entries: ManifestEntry[] }[]): GradebookView {
  const sections = format?.sections ?? [];
  const assignments: AssignmentInfo[] = sortAssignments(book.order, format, 'section').map(name => {
    const { questions, key } = book.defs[name], rule = format?.assignments[name];
    const finished = questions.length > 0 && !questionsWithoutPoints(questions, key.maxPoints).length;
    return { name, section: rule?.section ?? null, missingAs: rule?.missingAs ?? null, latePenalty: rule?.latePenalty ?? null, curve: rule?.curve ?? null, questions: questions.map(q => ({ id: q.id, max: key.maxPoints[q.id] ?? null })), max: finished ? Math.round(questions.reduce((s, q) => s + key.maxPoints[q.id], 0) * 100) / 100 : null };
  });
  const homeless = assignments.filter(a => !a.section).map(a => a.name);
  const problem = !format ? 'Choose how final grades are worked out.' : homeless.length ? `Pick a section for ${homeless.join(', ')}.` : null;

  const rows = new Map(book.rows.map(r => [JSON.stringify([r.class, r.student_id]), r]));
  const students = classes.flatMap(c => c.entries.map((e): StudentGrades => {
    const key = JSON.stringify([c.name, e.student_id]), row = rows.get(key); rows.delete(key);
    const scores = Object.fromEntries(assignments.map((a): [string, Score] => {
      const seg = row?.segments[a.name], { questions } = book.defs[a.name];
      const done = gradedQuestions(seg, questions), earned = seg?.present ? pointsEarned(seg, questions) : 0, recheck = seg?.recheck ?? [];
      const status: Status = done ? (recheck.length ? 'Recheck' : a.max !== null && done === questions.length ? 'Graded' : 'Partly graded') : !seg?.present ? 'N/A' : seg.submitted ? 'Not graded' : 'Missing';
      const counts = a.max === null ? null : status === 'Graded' ? { earned, max: a.max } : status === 'Missing' && a.missingAs !== null ? { earned: a.max * a.missingAs / 100, max: a.max } : null;
      return [a.name, { status, points: seg?.points ?? {}, recheck, done, earned, curved: null, late: !!seg?.late, submitted: !!seg?.submitted, choice: status === 'N/A' ? null : format?.students?.[e.student_id]?.[a.name] ?? null, worked: null, percent: null, dropped: null, counts }];
    }));
    return { className: c.name, student_id: e.student_id, name: e.name, scores, sections: [], uncurved: null, final: null };
  }));
  // Curves need everyone's scores, so assignments come first, then sections and finals, then the curve on finals.
  for (const a of assignments) {
    if (!a.curve || !a.max) continue;
    const done = students.filter(s => s.scores[a.name].status === 'Graded'), curved = curveScores(done.map(s => ({ className: s.className, percent: percentOf(s.scores[a.name].earned, a.max!)! })), a.curve);
    done.forEach((s, i) => Object.assign(s.scores[a.name], { curved: curved[i], counts: { earned: a.max! * curved[i] / 100, max: a.max! } }));
  }
  for (const a of assignments) for (const { scores: { [a.name]: score } } of students) {
    if (score.choice && 'dropped' in score.choice) score.dropped = 'teacher';
    if (a.max === null) continue; // nothing can count until the key is finished
    if (score.status === 'Graded' && score.late && a.latePenalty && a.max > 0) score.counts = { earned: Math.max(0, score.counts!.earned - a.max * a.latePenalty / 100), max: a.max };
    score.worked = score.counts && percentOf(score.counts.earned, a.max);
    if (score.choice && 'grade' in score.choice) score.counts = { earned: a.max * score.choice.grade / 100, max: a.max };
    score.percent = score.counts && percentOf(score.counts.earned, a.max);
    if (score.dropped) score.counts = null;
  }
  if (!problem) for (const s of students) {
    for (const x of sections) {
      // Always leaves one, so a section never disappears. Of equal scores, the one worth the most goes.
      const counted = assignments.filter(a => a.section === x.name && s.scores[a.name].counts && s.scores[a.name].percent !== null).sort((a, b) => s.scores[a.name].percent! - s.scores[b.name].percent! || b.max! - a.max!);
      for (const a of counted.slice(0, Math.min(x.dropLowest ?? 0, counted.length - 1))) Object.assign(s.scores[a.name], { counts: null, dropped: 'lowest' });
    }
    s.sections = sections.map(x => ({ name: x.name, weight: x.weight, percent: sectionPercent(x, assignments.filter(a => a.section === x.name).map(a => s.scores[a.name].counts).filter(c => c !== null)) }));
    s.uncurved = s.final = finalPercent(s.sections);
  }
  const finalCurve = format?.finalCurve ?? null;
  if (finalCurve) {
    const graded = students.filter(hasGradedWork), curved = curveScores(graded.map(s => ({ className: s.className, percent: s.uncurved! })), finalCurve);
    graded.forEach((s, i) => { s.final = curved[i]; });
  }
  return { sections, assignments, students, problem, former: rows.size, finalCurve };
}

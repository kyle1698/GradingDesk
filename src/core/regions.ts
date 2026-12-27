import type { Question, Region } from './types';
export function validateRegion(r: Region): string | null {
  if (![r.x, r.y, r.width, r.height].every(Number.isFinite)) return 'Region coordinates must be finite numbers.';
  if (r.x < 0 || r.y < 0 || r.width <= 0 || r.height <= 0 || r.x + r.width > 1 || r.y + r.height > 1)
    return 'Region must have non-zero area and lie within 0–1.';
  return null;
}
export function validateQuestions(questions: Question[]): string[] {
  const errs: string[] = []; const ids = new Set<string>();
  for (const q of questions) {
    if (!q.id || q.id.trim() !== q.id) errs.push(`Invalid question id: ${JSON.stringify(q.id)}`);
    if (ids.has(q.id)) errs.push(`Duplicate question id: ${q.id}`); ids.add(q.id);
    if (!Number.isInteger(q.page) || q.page < 1) errs.push(`Question ${q.id}: page must be a positive integer.`);
    const e = validateRegion(q.region); if (e) errs.push(`Question ${q.id}: ${e}`);
  }
  return errs;
}
// q1, q2, ... q10: the order used everywhere, however the boxes were drawn.
export const inOrder = (questions: Question[]): Question[] => [...questions].sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
export function questionsWithoutPoints(questions: Question[], maxPoints: Record<string, number>): string[] {
  return questions.filter(q => maxPoints[q.id] === undefined).map(q => q.id);
}
export function missingKeyQuestions(questions: Question[], keyPages: number): string[] {
  return questions.filter(q => q.page > keyPages).map(q => `Key PDF missing page ${q.page} for question ${q.id}`);
}

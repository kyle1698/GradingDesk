import type { DrawnQuestion, Question, Region } from './types';
export const MIN_SIZE = 0.01; // the smallest box, as a part of the page
export const MAX_QUESTIONS = 200;
export const isDrawn = (q: Question): q is DrawnQuestion => q.region !== undefined && q.page !== undefined;
export const questionsWithoutBox = (questions: Question[]): string[] => questions.filter(q => !isDrawn(q)).map(q => q.id);
export const freshQuestions = (count: number): Question[] => Array.from({ length: count }, (_, i) => ({ id: `q${i + 1}` }));
// Moves a box, or the sides named by the handle (like 'ne'). Stays on the page and never gets smaller than MIN_SIZE.
export function adjustRegion(r: Region, handle: string, dx: number, dy: number): Region {
  const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
  if (handle === 'move') return { ...r, x: clamp(r.x + dx, 0, 1 - r.width), y: clamp(r.y + dy, 0, 1 - r.height) };
  let left = r.x, top = r.y, right = r.x + r.width, bottom = r.y + r.height;
  if (handle.includes('w')) left = clamp(left + dx, 0, right - MIN_SIZE); if (handle.includes('e')) right = clamp(right + dx, left + MIN_SIZE, 1);
  if (handle.includes('n')) top = clamp(top + dy, 0, bottom - MIN_SIZE); if (handle.includes('s')) bottom = clamp(bottom + dy, top + MIN_SIZE, 1);
  return { x: left, y: top, width: right - left, height: bottom - top };
}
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
    if (q.page === undefined && q.region === undefined) continue; // not drawn yet
    if (!isDrawn(q)) { errs.push(`Question ${q.id}: has a page or a region, but not both.`); continue; }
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
  return questions.filter(isDrawn).filter(q => q.page > keyPages).map(q => `Key PDF missing page ${q.page} for question ${q.id}`);
}

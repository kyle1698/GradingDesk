// Compares a student's points on screen with what's in the gradebook, to show what isn't saved yet and what a save wrote.
import { parsePoints } from './gradebook';
import type { Question } from './types';

type Points = Record<string, string>;
// .5 and 0.5 are the same points. Text that isn't a number is kept, so it counts as an edit.
const plain = (v: string | undefined): string => { const text = (v ?? '').trim(), n = parsePoints(text); return n === null ? text : String(n); };
export const editedIds = (questions: Question[], saved: Points, now: Points): string[] => questions.map(q => q.id).filter(id => plain(saved[id]) !== plain(now[id]));

// `rechecked`: the question that was just confirmed again, if it needed that.
export function describeSave(questions: Question[], maxPoints: Record<string, number>, saved: Points, now: Points, rechecked: string | null): string[] {
  const edited = new Set(editedIds(questions, saved, now));
  return questions.filter(q => edited.has(q.id) || q.id === rechecked).map(({ id }) => {
    const before = plain(saved[id]), after = plain(now[id]), score = `${after}/${maxPoints[id] ?? '?'}`;
    if (!edited.has(id)) return `${id} rechecked, still ${after ? score : 'blank'}`;
    return `${id} ${after ? score : 'cleared'}${before && ` (was ${before})`}`;
  });
}

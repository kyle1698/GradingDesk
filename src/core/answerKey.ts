import { inOrder, isDrawn, validateQuestions } from './regions';
import type { AnswerKey, Boxes, KeyDoc, Question } from './types';
// A key's questions and max points live in the gradebook; an assignment's own key.json has only the boxes: { boxes: { q1: { page, region } } }.
// An exported key has to work without a gradebook, so its key.json is { questions, maxPoints }.
export const boxesOf = (questions: Question[]): { boxes: Boxes } => ({ boxes: Object.fromEntries(questions.filter(isDrawn).map(({ id, page, region }) => [id, { page, region }])) });
export function validateBoxes(doc: unknown): Boxes {
  const boxes = (doc as { boxes?: Boxes } | null)?.boxes;
  if (!boxes || typeof boxes !== 'object' || Array.isArray(boxes) || Object.values(boxes).some(b => !b || typeof b !== 'object' || !b.region || typeof b.region !== 'object')) throw new Error('Invalid key.json: expected { boxes: { question: { page, region } } }.');
  const errs = validateQuestions(Object.entries(boxes).map(([id, b]) => ({ id, page: b.page, region: b.region })));
  if (errs.length) throw new Error(`Invalid key.json: ${errs.join('; ')}`);
  return boxes;
}
// Questions without a box haven't been drawn yet.
export const withBoxes = (questions: Question[], boxes: Boxes): Question[] => questions.map(({ id }) => Object.hasOwn(boxes, id) ? { id, page: boxes[id].page, region: boxes[id].region } : { id });

// Checks an exported key, and what the key editor sends. Throws on anything malformed.
export function validateAnswerKey(doc: unknown): { questions: Question[]; key: KeyDoc } {
  const d = doc as AnswerKey | null;
  if (!d || typeof d !== 'object' || !Array.isArray(d.questions) || !d.maxPoints || typeof d.maxPoints !== 'object' || Array.isArray(d.maxPoints))
    throw new Error('Invalid key.json: expected { questions: [...], maxPoints: {...} }.');
  if (d.questions.some(q => !q || typeof q !== 'object' || typeof q.id !== 'string' || q.region === null)) throw new Error('Invalid key.json: every question needs an id, and a page and region once its box is drawn.');
  const errs = validateQuestions(d.questions);
  if (errs.length) throw new Error(`Invalid key.json: ${errs.join('; ')}`);
  const ids = new Set(d.questions.map(q => q.id));
  for (const [qid, v] of Object.entries(d.maxPoints)) {
    if (!ids.has(qid)) throw new Error(`Invalid key.json: max points for unknown question ${qid}.`);
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error(`Invalid key.json: max points for ${qid} must be a non-negative number.`);
  }
  return { questions: inOrder(structuredClone(d.questions)), key: { maxPoints: { ...d.maxPoints } } };
}

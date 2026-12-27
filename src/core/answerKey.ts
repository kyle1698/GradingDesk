import { inOrder, validateQuestions } from './regions';
import type { AnswerKey, KeyDoc, Question } from './types';
// Checks the contents of key.json: question boxes plus max points. Throws on anything malformed.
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

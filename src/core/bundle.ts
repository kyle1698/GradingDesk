import { validateTemplate } from './regions';
import type { KeyDoc, Question, TemplateDoc } from './types';
export function validateAssignmentBundle(template: unknown, key: unknown): { questions: Question[]; key: KeyDoc } {
  if (!template || typeof template !== 'object' || !Array.isArray((template as TemplateDoc).questions)) throw new Error('Invalid template.json: expected { questions: [...] }.');
  const questions = (template as TemplateDoc).questions as Question[];
  const errs = validateTemplate(questions);
  if (errs.length) throw new Error(`Invalid template.json: ${errs.join('; ')}`);
  if (!key || typeof key !== 'object' || !key || typeof (key as KeyDoc).maxPoints !== 'object' || (key as KeyDoc).maxPoints === null || Array.isArray((key as KeyDoc).maxPoints)) throw new Error('Invalid key.json: expected { maxPoints: {...} }.');
  const ids = new Set(questions.map(q => q.id));
  for (const [qid, v] of Object.entries((key as KeyDoc).maxPoints)) {
    if (!ids.has(qid)) throw new Error(`Invalid key.json: max points for unknown question ${qid}.`);
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error(`Invalid key.json: max points for ${qid} must be a non-negative number.`);
  }
  return { questions: JSON.parse(JSON.stringify(questions)), key: { maxPoints: { ...(key as KeyDoc).maxPoints } } };
}

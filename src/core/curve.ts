// Curves: a rule that raises percentages in the gradebook view, for one assignment or for the whole course's final grades.
// Always covers every class. Saved in grade_format.json as the rule, not its result, so it follows the scores as they change. Never lowers a grade.
// topAdd: add the same to everyone until the highest score is 100%. top: multiply instead. average: add the same to everyone until the average is `amount`.
export type CurveKind = 'topAdd' | 'top' | 'average';
export interface Curve {
  kind: CurveKind; amount?: number; // amount: the average to reach, for 'average' only
  lump?: boolean; // work it out from all classes together; left out, each class gets its own
  over100?: boolean; // let curved grades pass 100%
}
type Score = { className: string; percent: number };
const num = (n: number, digits = 1) => String(Number(n.toFixed(digits)));

// The first thing wrong with a curve, in words for the teacher, or null.
export function curveProblem(c: Curve): string | null {
  if (!['topAdd', 'top', 'average'].includes(c.kind)) return 'Choose a kind of curve.';
  if (c.kind === 'average' && !(typeof c.amount === 'number' && c.amount > 0 && c.amount <= 100)) return 'Enter the average to reach, above 0 and up to 100.';
  if ([c.lump, c.over100].some(b => b !== undefined && typeof b !== 'boolean')) return 'Curve options must be true or false.';
  return null;
}
export const describeCurve = (c: Curve): string => [
  c.kind === 'topAdd' ? 'top score to 100% by adding' : c.kind === 'top' ? 'top score to 100% by multiplying' : `average to ${num(c.amount!)}%`,
  c.lump && 'all classes lumped', c.over100 && c.kind === 'average' && 'can pass 100%',
].filter(Boolean).join(', ');

// What the curve does to each class's scores. A class with nothing above 0% isn't curved: there is no top score to raise.
function changes(scores: Score[], c: Curve): Map<string, { times: number; add: number }> {
  const problem = curveProblem(c); if (problem) throw new Error(`Invalid curve: ${problem}`);
  return new Map([...new Set(scores.map(s => s.className))].map(name => {
    const percents = scores.filter(s => c.lump || s.className === name).map(s => s.percent), top = Math.max(...percents), change = { times: 1, add: 0 };
    if (top > 0) {
      if (c.kind === 'topAdd') change.add = Math.max(0, 100 - top);
      else if (c.kind === 'top') change.times = Math.max(1, 100 / top);
      else change.add = Math.max(0, c.amount! - percents.reduce((a, b) => a + b, 0) / percents.length);
    }
    return [name, change];
  }));
}
// Each score after the curve, in the same order.
export function curveScores(scores: Score[], c: Curve): number[] {
  const change = changes(scores, c);
  return scores.map(({ className, percent }) => {
    const { times, add } = change.get(className)!, raised = percent * times + add;
    return c.over100 ? raised : Math.min(raised, Math.max(100, percent)); // extra credit earned before the curve is kept
  });
}
// The same change in words, by class, like +14%.
export const curveBoosts = (scores: Score[], c: Curve): Map<string, string> =>
  new Map([...changes(scores, c)].map(([name, { times, add }]) => [name, num(add) !== '0' ? `+${num(add)}%` : num(times, 2) !== '1' ? `×${num(times, 2)}` : 'no change']));

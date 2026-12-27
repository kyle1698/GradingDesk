// Curves: a rule that raises percentages in the gradebook view, for one assignment or for final grades.
// Saved in grade_format.json as the rule, not its result, so it follows the scores as they change. Never lowers a grade.
export type CurveKind = 'topAdd' | 'top' | 'add' | 'average';
export const needsAmount = (kind: CurveKind): boolean => kind === 'add' || kind === 'average';
export interface Curve {
  kind: CurveKind; amount?: number; // add: percentage points to add. average: the average to reach. The rest take none: the highest score becomes 100% by adding the same to everyone (topAdd) or by multiplying (top)
  classes?: string[]; // left out: every class
  perClass?: boolean; // work the curve out from each class's own scores instead of all of them together
  over100?: boolean; // let curved grades pass 100%
}
const num = (n: number) => String(Math.round(n * 10) / 10);

// The first thing wrong with a curve, in words for the teacher, or null.
export function curveProblem(c: Curve): string | null {
  if (!['topAdd', 'top', 'add', 'average'].includes(c.kind)) return 'Choose a kind of curve.';
  if (needsAmount(c.kind) && !(typeof c.amount === 'number' && c.amount > 0 && c.amount <= 100)) return c.kind === 'add' ? 'Enter how much to add, above 0 and up to 100.' : 'Enter the average to reach, above 0 and up to 100.';
  if (c.classes !== undefined && !(Array.isArray(c.classes) && c.classes.length && c.classes.every(x => typeof x === 'string'))) return 'Pick at least one class.';
  if ([c.perClass, c.over100].some(b => b !== undefined && typeof b !== 'boolean')) return 'Curve options must be true or false.';
  return null;
}
export const describeCurve = (c: Curve): string => [
  c.kind === 'add' ? `+${num(c.amount!)}%` : c.kind === 'topAdd' ? 'top score to 100% by adding' : c.kind === 'top' ? 'top score to 100% by multiplying' : `average to ${num(c.amount!)}%`,
  c.classes?.join(' and '), c.perClass && c.kind !== 'add' && 'each class separately', c.over100 && needsAmount(c.kind) && 'can pass 100%',
].filter(Boolean).join(', ');

// Each score after the curve, in the same order, or null where the curve leaves that class out.
export function curveScores(scores: { className: string; percent: number }[], c: Curve): (number | null)[] {
  const problem = curveProblem(c); if (problem) throw new Error(`Invalid curve: ${problem}`);
  const included = (className: string) => !c.classes || c.classes.includes(className);
  const change = new Map<string, (p: number) => number>();
  return scores.map(({ className, percent }) => {
    if (!included(className)) return null;
    const group = c.perClass ? className : ''; let f = change.get(group);
    if (!f) change.set(group, f = changeFor(scores.filter(s => c.perClass ? s.className === className : included(s.className)).map(s => s.percent), c));
    const raised = f(percent); return c.over100 ? raised : Math.min(raised, Math.max(100, percent)); // extra credit earned before the curve is kept
  });
}
function changeFor(percents: number[], c: Curve): (p: number) => number {
  if (c.kind === 'add') return p => p + c.amount!;
  const top = Math.max(...percents);
  if (c.kind === 'topAdd') return p => p + Math.max(0, 100 - top);
  if (c.kind === 'top') return p => top > 0 && top < 100 ? p * 100 / top : p;
  const lift = Math.max(0, c.amount! - percents.reduce((a, b) => a + b, 0) / percents.length); return p => p + lift;
}

// The controls for one curve, shared by Grade settings and the distribution page.
import { curveProblem, describeCurve, type Curve, type CurveKind } from '../core/curve';
import { parsePoints } from '../core/gradebook';

import { Why, bad } from './Why';

export type CurveDraft = { kind: CurveKind | ''; amount: string; lump: boolean; over100: boolean };
export const toDraft = (c?: Curve | null): CurveDraft => ({ kind: c?.kind ?? '', amount: String(c?.amount ?? ''), lump: c?.lump ?? false, over100: c?.over100 ?? false });
// Null for no curve. A half-typed amount comes back as NaN, which curveProblem() explains.
export const toCurve = (d: CurveDraft): Curve | null => d.kind ? { kind: d.kind, ...(d.kind === 'average' && { amount: parsePoints(d.amount.trim()) ?? NaN }), ...(d.lump && { lump: true }), ...(d.kind === 'average' && d.over100 && { over100: true }) } : null;
export const draftProblem = (d: CurveDraft): string | null => { const c = toCurve(d); return c && curveProblem(c); };

// Each kind has its own color (the curve-* classes), used for its badge and for its bars in the charts.
export const badgeText = (c: Curve) => describeCurve({ kind: c.kind, amount: c.amount });
export const CurveBadge = ({ curve }: { curve: Curve }) => <span className={`curve-badge curve-${curve.kind}`} title={`Curve: ${describeCurve(curve)}`}>{badgeText(curve)}</span>;

export function CurveFields({ value, onChange, suffix = '', canLump = true }: { value: CurveDraft; onChange: (d: CurveDraft) => void; suffix?: string; canLump?: boolean }) { // suffix: tells the controls apart when there are several, like " for hw1"
  const set = (change: Partial<CurveDraft>) => onChange({ ...value, ...change });
  const wrong = !!value.amount.trim() && draftProblem(value);
  return <>
    <select aria-label={`Curve${suffix}`} value={value.kind} onChange={e => set({ kind: e.target.value as CurveKind | '' })}><option value="">None</option><option value="topAdd">Add points until the top score is 100%</option><option value="average">Add points until the average is…</option><option value="top">Multiply until the top score is 100%</option></select>
    {value.kind === 'average' && <label><input className={`weight ${bad(wrong) || (value.amount.trim() ? '' : 'needs')}`} inputMode="decimal" aria-label={`Curve amount${suffix}`} value={value.amount} onChange={e => set({ amount: e.target.value })} /> %<Why text={wrong && 'Above 0 and up to 100'} /></label>}
    {value.kind && canLump && <label title="Work the curve out from all classes together, so every class gets the same change"><input type="checkbox" aria-label={`Lump all classes${suffix}`} checked={value.lump} onChange={e => set({ lump: e.target.checked })} /> Lump all classes</label>}
    {value.kind === 'average' && <label><input type="checkbox" aria-label={`Allow curved grades to exceed 100%${suffix}`} checked={value.over100} onChange={e => set({ over100: e.target.checked })} /> Allow curved grades to exceed 100%</label>}
  </>;
}

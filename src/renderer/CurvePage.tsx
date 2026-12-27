// The distribution page: charts for one assignment or for the whole course, with a curve to try out.
// A curve being edited is only a preview until Apply saves it in the course's grade settings.
import { useState } from 'react';
import { curveBoosts, curveProblem, curveScores, describeCurve, type Curve, type CurveKind } from '../core/curve';
import { hasGradedWork, mean, percentOf, type AssignmentInfo, type GradebookView } from '../core/finalGrades';
import { parsePoints } from '../core/gradebook';
import { Distribution, type Group } from './Distribution';

type Save = (assignment: string | null, curve: Curve | null) => Promise<boolean>;
type Props = { data: GradebookView; a?: AssignmentInfo; classes: string[]; shown: string[]; onPick: (assignment: string) => void; onCurve: Save };
const asSaved = (c: Curve | null) => JSON.stringify(c && [c.kind, c.amount, !!c.lump, !!c.over100]);

export function CurvePage(props: Props) {
  const { data, a, onPick } = props, saved = a ? a.curve : data.finalCurve;
  const inUse = [...data.assignments.map(x => ({ name: x.name, label: x.name, curve: x.curve })), { name: '', label: 'Whole course', curve: data.finalCurve }].filter(x => x.curve);
  return <><div className="bar-row"><label>Show <select aria-label="Show" value={a?.name ?? ''} onChange={e => onPick(e.target.value)}><option value="">Whole course (final grades)</option><optgroup label="Assignments">{data.assignments.map(x => <option key={x.name} value={x.name}>{x.name}</option>)}</optgroup></select></label></div>
    <div className="bar-row curves-in-use"><span>Curves in use:</span>{inUse.map(x => <button key={x.name} className={x.name === (a?.name ?? '') ? 'on' : ''} onClick={() => { if (x.name !== (a?.name ?? '')) onPick(x.name); }}><b>{x.label}:</b> {describeCurve(x.curve!)}</button>)}{!inUse.length && <span className="muted">none</span>}</div>
    <CurveView key={JSON.stringify([a?.name, saved])} {...props} saved={saved} /></>;
}

function CurveView({ data, a, classes, shown, onCurve, saved }: Props & { saved: Curve | null }) {
  const [kind, setKind] = useState<CurveKind | ''>(saved?.kind ?? ''); const [amount, setAmount] = useState(String(saved?.amount ?? ''));
  const [lump, setLump] = useState(saved?.lump ?? false); const [over100, setOver100] = useState(saved?.over100 ?? false);
  const draft: Curve | null = kind ? { kind, ...(kind === 'average' && { amount: parsePoints(amount.trim()) ?? NaN }), ...(lump && { lump }), ...(kind === 'average' && over100 && { over100 }) } : null;
  const problem = draft && curveProblem(draft), curve = problem ? null : draft, changed = asSaved(draft) !== asSaved(saved);

  // Assignment scores leave missing work out, so zeros can't distort the shape. Final grades already follow the course's missing rule.
  const raw = data.students.flatMap(s => { const p = a ? (s.scores[a.name].status === 'Graded' ? percentOf(s.scores[a.name].earned, a.max!) : null) : s.uncurved; return p === null ? [] : [{ className: s.className, student: `${s.student_id} ${s.name}`, percent: p, curvable: !!a || hasGradedWork(s) }]; });
  const curvable = raw.filter(s => s.curvable), after = curve && curveScores(curvable, curve), boosts = curve && curveBoosts(curvable, curve);
  const scores = raw.map(s => ({ ...s, before: s.percent, percent: after && s.curvable ? after[curvable.indexOf(s)] : s.percent }));
  const groups = shown.map((name): Group => {
    const mine = scores.filter(s => s.className === name), given = data.students.filter(s => s.className === name && s.scores[a?.name ?? '']?.status !== 'N/A').length;
    return { name, scores: mine, left: given - mine.length, boost: boosts?.get(name) ?? 'no change' };
  });
  const cannotSave = a ? !a.section : !!data.problem;
  const short = curve?.kind === 'average' ? (curve.lump ? [undefined] : classes).flatMap(cls => {
    const mine = scores.filter(x => x.curvable && (!cls || x.className === cls)).map(x => x.percent), m = mean(mine);
    return m !== null && Math.max(...mine) > 0 && m < curve.amount! - 0.05 ? [`${cls ?? 'The average'} reaches ${Math.round(m * 10) / 10}%`] : [];
  }) : [];
  const status = problem ?? (!raw.length ? '' : cannotSave ? 'Preview only. Fill in the grade settings to save a curve.' : changed ? 'Preview only until you apply it.' : saved ? 'Applied. It follows the scores as they change.' : '');

  return <>
    <form className="bar-row curve-bar" onSubmit={e => { e.preventDefault(); if (changed && !problem && !cannotSave) void onCurve(a?.name ?? null, draft); }}>
      <label>{a ? `Curve for ${a.name}` : 'Course curve'} <select aria-label="Curve" value={kind} onChange={e => setKind(e.target.value as CurveKind | '')}><option value="">None</option><option value="topAdd">Add points until the top score is 100%</option><option value="average">Add points until the average is…</option><option value="top">Multiply until the top score is 100%</option></select></label>
      {kind === 'average' && <label><input className="weight" inputMode="decimal" aria-label="Curve amount" value={amount} onChange={e => setAmount(e.target.value)} /> %</label>}
      {kind && classes.length > 1 && <label title="Work the curve out from all classes together, so every class gets the same change"><input type="checkbox" checked={lump} onChange={e => setLump(e.target.checked)} /> Lump all classes</label>}
      {kind === 'average' && <label><input type="checkbox" checked={over100} onChange={e => setOver100(e.target.checked)} /> Allow curved grades to exceed 100%</label>}
      {(changed || kind) && <button className="primary" disabled={!changed || !!problem || cannotSave}>Apply</button>}
      <span className="muted">{status}{short.length > 0 && ` ${short.join(', ')}, because grades stop at 100%.`}</span>
    </form>
    {!a && kind && data.assignments.some(x => x.curve) && <p className="muted">Assignment curves are already counted in these grades. The course curve goes on top.</p>}
    <Distribution groups={groups} leftLabel={a ? 'Not counted' : 'No grade yet'} curved={!!curve} />
  </>;
}

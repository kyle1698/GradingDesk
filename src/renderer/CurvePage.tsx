// The distribution page: charts for one assignment or for final grades, with a curve to try out.
// A curve being edited is only a preview until Apply saves it in the course's grade settings.
import { useState } from 'react';
import { curveProblem, curveScores, needsAmount, type Curve, type CurveKind } from '../core/curve';
import { mean, percentOf, type AssignmentInfo, type GradebookView } from '../core/finalGrades';
import { parsePoints } from '../core/gradebook';
import { Distribution, type Group } from './Distribution';

type Save = (assignment: string | null, curve: Curve | null) => Promise<boolean>;
type Props = { data: GradebookView; a?: AssignmentInfo; classes: string[]; shown: string[]; onPick: (assignment: string) => void; onCurve: Save };

export function CurvePage(props: Props) {
  const { data, a, onPick } = props, saved = a ? a.curve : data.finalCurve;
  return <><div className="bar-row"><label>Show <select aria-label="Show" value={a?.name ?? ''} onChange={e => onPick(e.target.value)}><option value="">Final grades</option>{data.assignments.map(x => <option key={x.name} value={x.name}>{x.name}</option>)}</select></label></div>
    <CurveView key={JSON.stringify([a?.name, saved])} {...props} saved={saved} /></>;
}

function CurveView({ data, a, classes, shown, onCurve, saved }: Props & { saved: Curve | null }) {
  const [kind, setKind] = useState<CurveKind | ''>(saved?.kind ?? ''); const [amount, setAmount] = useState(String(saved?.amount ?? ''));
  const [picked, setPicked] = useState(saved?.classes ?? classes); const [perClass, setPerClass] = useState(saved?.perClass ?? false); const [over100, setOver100] = useState(saved?.over100 ?? false);
  const several = classes.filter(c => picked.includes(c)).length > 1;
  const draft: Curve | null = kind ? {
    kind, ...(needsAmount(kind) && { amount: parsePoints(amount.trim()) ?? NaN }), ...(classes.some(c => !picked.includes(c)) && { classes: classes.filter(c => picked.includes(c)) }),
    ...(kind !== 'add' && several && perClass && { perClass }), ...(needsAmount(kind) && over100 && { over100 }),
  } : null;
  const problem = draft && curveProblem(draft), curve = problem ? null : draft, changed = JSON.stringify(draft) !== JSON.stringify(saved);

  // Assignment scores leave missing work out, so zeros can't distort the shape. Final grades already follow the course's missing rule.
  const raw = data.students.flatMap(s => { const p = a ? (s.scores[a.name].status === 'Graded' ? percentOf(s.scores[a.name].earned, a.max!) : null) : s.uncurved; return p === null ? [] : [{ className: s.className, student: `${s.student_id} ${s.name}`, percent: p }]; });
  const curved = curve && curveScores(raw, curve), scores = raw.map((s, i) => ({ ...s, before: s.percent, percent: curved?.[i] ?? s.percent }));
  const groups = shown.map((name): Group => {
    const mine = scores.filter(s => s.className === name), given = data.students.filter(s => s.className === name && s.scores[a?.name ?? '']?.status !== 'N/A').length;
    return { name, scores: mine, left: given - mine.length };
  });
  const cannotSave = a ? !a.section : !!data.problem;
  const reached = (cls?: string) => mean(scores.filter((x, i) => curved && curved[i] !== null && (!cls || x.className === cls)).map(x => x.percent));
  const short = curve?.kind === 'average' ? (curve.perClass ? classes : [undefined]).flatMap(cls => { const m = reached(cls); return m !== null && m < curve.amount! - 0.05 ? [`${cls ?? 'The average'} reaches ${Math.round(m * 10) / 10}%`] : []; }) : [];
  const status = problem ?? (!raw.length ? '' : cannotSave ? 'Preview only. Fill in the grade settings to save a curve.' : changed ? 'Preview only until you apply it.' : saved ? 'Applied. It follows the scores as they change.' : '');

  return <>
    <form className="bar-row curve-bar" onSubmit={e => { e.preventDefault(); if (changed && !problem && !cannotSave) void onCurve(a?.name ?? null, draft); }}>
      <label>Curve <select aria-label="Curve" value={kind} onChange={e => setKind(e.target.value as CurveKind | '')}><option value="">None</option><option value="topAdd">Add points until the top score is 100%</option><option value="top">Multiply until the top score is 100%</option><option value="add">Add a set amount</option><option value="average">Raise the average</option></select></label>
      {kind && needsAmount(kind) && <label>{kind === 'add' ? 'by' : 'to'} <input className="weight" inputMode="decimal" aria-label="Curve amount" value={amount} onChange={e => setAmount(e.target.value)} /> %</label>}
      {kind === 'add' && curve && a?.max && <span className="muted">({Math.round(a.max * curve.amount!) / 100} of {a.max} points)</span>}
      {kind && classes.length > 1 && <span className="checks">{classes.map(c => <label key={c}><input type="checkbox" checked={picked.includes(c)} onChange={e => setPicked(p => e.target.checked ? [...p, c] : p.filter(x => x !== c))} /> {c}</label>)}</span>}
      {kind && kind !== 'add' && several && <label><input type="checkbox" checked={perClass} onChange={e => setPerClass(e.target.checked)} /> Work out separately for each class</label>}
      {kind && needsAmount(kind) && <label><input type="checkbox" checked={over100} onChange={e => setOver100(e.target.checked)} /> Allow curved grades to exceed 100%</label>}
      {(changed || kind) && <button className="primary" disabled={!changed || !!problem || cannotSave}>Apply</button>}
      <span className="muted">{status}{short.length > 0 && ` ${short.join(', ')}, because grades stop at 100%.`}</span>
    </form>
    <Distribution groups={groups} leftLabel={a ? 'Not counted' : 'No grade yet'} curved={!!curve} />
  </>;
}

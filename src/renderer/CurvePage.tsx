// The distribution page: charts for one assignment or for the whole course, with a curve to try out.
// A curve being edited is only a preview until Apply saves it in the course's grade settings.
import { useState } from 'react';
import { curveBoosts, curveScores, type Curve } from '../core/curve';
import { hasGradedWork, mean, percentOf, type AssignmentInfo, type GradebookView } from '../core/finalGrades';
import { badgeText, CurveFields, draftProblem, toCurve, toDraft } from './CurveFields';
import { Distribution, type Group } from './Distribution';

type Save = (assignment: string | null, curve: Curve | null) => Promise<boolean>;
type Props = { data: GradebookView; a?: AssignmentInfo; classes: string[]; shown: string[]; onPick: (assignment: string) => void; onCurve: Save };
const asSaved = (c: Curve | null) => JSON.stringify(c && [c.kind, c.amount, !!c.lump, !!c.over100]);

export function CurvePage(props: Props) {
  const { data, a, onPick } = props, saved = a ? a.curve : data.finalCurve;
  const badge = (curve: Curve | null) => curve ? { className: `curve-${curve.kind}`, 'data-badge': badgeText(curve) } : {};
  return <><div className="bar-row"><label>Show <select aria-label="Show" className="badges" value={a?.name ?? ''} onChange={e => onPick(e.target.value)}><option value="" {...badge(data.finalCurve)}>Full course</option>{data.assignments.map(x => <option key={x.name} value={x.name} {...badge(x.curve)}>{x.name}</option>)}</select></label></div>
    <CurveView key={JSON.stringify([a?.name, saved])} {...props} saved={saved} /></>;
}

function CurveView({ data, a, classes, shown, onCurve, saved }: Props & { saved: Curve | null }) {
  const [draft, setDraft] = useState(() => toDraft(saved));
  const edited = toCurve(draft), problem = draftProblem(draft), curve = problem ? null : edited, changed = asSaved(edited) !== asSaved(saved);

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
  const status = problem ?? (!raw.length ? '' : cannotSave ? 'Preview only. Fill in the grade settings to save a curve.' : changed ? 'Preview only until you apply it.' : saved ? 'Applied.' : '');

  return <>
    <form className="bar-row curve-bar" onSubmit={e => { e.preventDefault(); if (changed && !problem && !cannotSave) void onCurve(a?.name ?? null, edited); }}>
      <span>{a ? `Curve for ${a.name}` : 'Course curve'}</span><CurveFields value={draft} onChange={setDraft} canLump={classes.length > 1} />
      {(changed || draft.kind) && <button className="primary" disabled={!changed || !!problem || cannotSave}>Apply</button>}
      <span className="muted">{status}{short.length > 0 && ` ${short.join(', ')}, because grades stop at 100%.`}</span>
    </form>
    <Distribution groups={groups} leftLabel={a ? 'Not counted' : 'No grade yet'} curve={curve} />
  </>;
}

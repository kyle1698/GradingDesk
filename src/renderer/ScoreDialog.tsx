// How one student's assignment counts: shows how the grade was worked out, and lets the teacher mark it late, set the grade or drop it.
// The points themselves are changed in the grading view.
import { useState } from 'react';
import { parsePoints } from '../core/gradebook';
import { percentOf, type AssignmentInfo, type StudentGrades } from '../core/finalGrades';
import type { Choice } from '../core/gradebookRules';
import { Modal } from './Modal';
import { Why, bad } from './Why';

export type SaveScore = (s: StudentGrades, assignment: string, late: boolean, choice: Choice | null) => Promise<string | null>; // an error to show, or null when done
const pct = (n: number) => `${Math.round(n * 10) / 10}%`;

export function ScoreDialog({ s, a, onSave, onClose }: { s: StudentGrades; a: AssignmentInfo; onSave: SaveScore; onClose: () => void }) {
  const score = s.scores[a.name], graded = score.status === 'Graded', raw = graded ? percentOf(score.earned, a.max!) : null, before = score.curved ?? raw;
  const [late, setLate] = useState(score.late), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [as, setAs] = useState<'worked' | 'grade' | 'dropped'>(!score.choice ? 'worked' : 'dropped' in score.choice ? 'dropped' : 'grade');
  const [grade, setGrade] = useState(score.choice && 'grade' in score.choice ? String(score.choice.grade) : '');
  const worked = before !== null ? Math.max(0, before - (late ? a.latePenalty ?? 0 : 0)) : score.status === 'Missing' ? a.missingAs : null;
  const typed = parsePoints(grade), wrong = as === 'grade' && !!grade.trim() && typed === null, canSet = !!a.max;
  const save = async () => { setBusy(true); const e = await onSave(s, a.name, late, as === 'worked' ? null : as === 'dropped' ? { dropped: true } : { grade: typed! }); setBusy(false); if (e) setError(e); };
  return <Modal title={`${a.name}: ${s.student_id} ${s.name}`} onClose={onClose}><form onSubmit={e => { e.preventDefault(); if (!busy && !(as === 'grade' && typed === null)) void save(); }}>
    <table className="steps"><tbody>
      <tr><th>Score</th><td>{raw !== null ? `${score.earned}/${a.max} = ${pct(raw)}` : graded ? `${score.earned}/${a.max}` : score.status}</td></tr>
      {score.curved !== null && <tr><th>After the curve</th><td>{pct(score.curved)}</td></tr>}
      <tr><th>Late</th><td><label><input type="checkbox" checked={late} onChange={e => setLate(e.target.checked)} /> {score.submitted ? 'Turned in late' : 'Not turned in yet, and late when it is'}</label>
        <div className="hint">{a.latePenalty === null ? 'No late penalty is set for this assignment (Grade settings).' : score.submitted ? `Takes ${pct(a.latePenalty)} off.` : `Takes ${pct(a.latePenalty)} off once it's turned in. Until then it counts like any missing work.`}</div></td></tr>
      <tr><th>Counts as</th><td><div className="bar-row"><select aria-label="Counts as" value={as} disabled={!a.section} onChange={e => setAs(e.target.value as typeof as)}>
          <option value="worked">{worked === null ? 'Not counted yet' : pct(worked)} (default)</option><option value="grade" disabled={!canSet}>A grade I set</option><option value="dropped">Dropped</option></select>
        {as === 'grade' && <label><input autoFocus className={`weight ${bad(wrong) || (grade.trim() ? '' : 'needs')}`} inputMode="decimal" aria-label="Grade" value={grade} onChange={e => setGrade(e.target.value)} /> %</label>}</div>
        <Why text={wrong && 'Use a number like 85 or 92.5'} />
        <div className="hint">{!a.section ? `Pick a section for ${a.name} in Grade settings first.` : as === 'grade' ? 'Used exactly as typed: no curve or late penalty on top.' : as === 'dropped' ? "Doesn't count toward the final grade at all. The score stays in the gradebook, so you can undo this." : score.dropped === 'lowest' ? `Left out right now, as one of the lowest in ${a.section}.` : !canSet ? 'You can set a grade once the key has points.' : ''}</div></td></tr>
    </tbody></table>
    <footer><Why text={error} /><span className="hint">Only for this student.</span><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy || as === 'grade' && typed === null}>Save</button></footer>
  </form></Modal>;
}

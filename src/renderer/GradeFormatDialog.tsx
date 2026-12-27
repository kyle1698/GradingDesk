// Everything that decides a course's final grades: asked when creating a course, and changed later as Grade settings.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { parsePoints } from '../core/gradebook';
import { describeCurve, type Curve } from '../core/curve';
import { formatProblem, isTotalPoints, totalPoints, validMissingAs, type Combine, type GradeFormat } from '../core/gradeFormat';

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (!ref.current!.open) ref.current!.showModal(); }, []);
  return <dialog className="modal" ref={ref} onCancel={e => { e.preventDefault(); onClose(); }}><h3>{title}</h3>{children}</dialog>;
}

type Save = Promise<string | null>; // an error to show in the dialog, or null when done
type Row = { key: number; name: string; weight: string; combine: Combine }; // key: lets a section be renamed without losing its assignments
type Props = { course: string; isNew: boolean; format: GradeFormat | null; assignments: string[]; onSave: (course: string, format: GradeFormat) => Save; onCurve: (assignment: string | null) => void; onClose: () => void }; // onCurve: closes this and opens the curve next to its charts

export function GradeFormatDialog({ course, isNew, format, assignments, onSave, onCurve, onClose }: Props) {
  const [name, setName] = useState(course); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'points' | 'weighted' | null>(format ? (isTotalPoints(format) ? 'points' : 'weighted') : null);
  const [rows, setRows] = useState<Row[]>(() => format && !isTotalPoints(format)
    ? format.sections.map((s, key) => ({ ...s, key, weight: String(s.weight) }))
    : [0, 1].map(key => ({ key, name: '', weight: '', combine: 'percentages' })));
  const nextKey = useRef(rows.length);
  const [picked, setPicked] = useState<Record<string, number>>(() => Object.fromEntries(assignments.map(a => [a, rows.findIndex(r => r.name !== '' && r.name === format?.assignments[a]?.section)])));
  const [missing, setMissing] = useState<Record<string, string>>(() => Object.fromEntries(assignments.map(a => [a, String(format?.assignments[a]?.missingAs ?? '')]))); const sameMissing = new Set(Object.values(missing)).size === 1;
  const [curves, setCurves] = useState(() => Object.fromEntries(assignments.map(a => [a, format?.assignments[a]?.curve]))); const [finalCurve, setFinalCurve] = useState(format?.finalCurve);
  const percent = (text: string) => text.trim() === '' ? undefined : parsePoints(text.trim()) ?? NaN, badPercent = (text: string) => percent(text) !== undefined && !validMissingAs(percent(text));
  const edit = (key: number, change: Partial<Row>) => setRows(rs => rs.map(r => r.key === key ? { ...r, ...change } : r));

  const rules = (sectionOf: (a: string) => string) => Object.fromEntries(assignments.map(a => [a, { section: sectionOf(a), ...(percent(missing[a]) !== undefined && { missingAs: percent(missing[a]) }), ...(curves[a] && { curve: curves[a] }) }]));
  const last = finalCurve && { finalCurve };
  const built: GradeFormat = mode === 'weighted' ? {
    sections: rows.map(r => ({ name: r.name.trim(), weight: parsePoints(r.weight.trim()) ?? NaN, combine: r.combine })),
    assignments: rules(a => (rows.length === 1 ? rows[0] : rows.find(r => r.key === picked[a]))?.name.trim() ?? ''), ...last,
  } : totalPoints(assignments, { sections: [], assignments: rules(() => ''), ...last });
  const badMissing = assignments.find(a => badPercent(missing[a])), started = useRef(JSON.stringify([mode, built])), changed = started.current !== JSON.stringify([mode, built]);
  const problem = !name.trim() ? 'Give the course a name.' : !mode ? 'Choose how final grades are worked out.' : formatProblem(built) ?? (badMissing ? `Missing work for ${badMissing} must be 0 to 100, or blank.` : null);
  const total = built.sections.reduce((sum, s) => sum + (s.weight || 0), 0);
  const save = async () => { setBusy(true); const e = await onSave(name.trim(), built); setBusy(false); if (e) setError(e); };

  const sectioned = mode === 'weighted' && rows.length > 1;
  const curveCell = (a: string | null, curve: Curve | undefined, remove: () => void) => <span className="bar-row">{curve ? describeCurve(curve) : <span className="hint">None</span>}
    <button type="button" aria-label={`${curve ? 'Edit' : 'Add'} curve for ${a ?? 'final grades'}`} disabled={!format || changed || !!problem} title={!format || changed || problem ? 'Save these settings first' : undefined} onClick={() => onCurve(a)}>{curve ? 'Edit' : 'Add'}</button>
    {curve && <button type="button" aria-label={`Remove curve for ${a ?? 'final grades'}`} onClick={remove}>Remove</button>}</span>;
  return <Modal title={isNew ? 'New course' : `Grade settings for ${course}`} onClose={onClose}>
    <form onSubmit={e => { e.preventDefault(); if (!problem && !busy) void save(); }}>
      {isNew && <label>Name <input autoFocus value={name} onChange={e => setName(e.target.value)} /></label>}
      <p>How are final grades worked out? This applies to every class in the course.</p>
      <label className="choice"><input type="radio" name="mode" checked={mode === 'points'} onChange={() => setMode('points')} />
        <span><b>Total points</b><br />Points earned out of points possible, across all work. A 50-point test counts five times as much as a 10-point quiz.</span></label>
      <label className="choice"><input type="radio" name="mode" checked={mode === 'weighted'} onChange={() => setMode('weighted')} />
        <span><b>Weighted sections</b><br />Group work into sections like Homework and Tests, each worth part of the final grade.</span></label>
      {mode === 'weighted' && <>
        <table><thead><tr><th>Section</th><th>Weight</th><th>Add up by</th><th /></tr></thead>
          <tbody>{rows.map((r, i) => <tr key={r.key}>
            <td><input aria-label={`Section ${i + 1} name`} placeholder={['Homework', 'Tests'][i] ?? 'Name'} value={r.name} onChange={e => edit(r.key, { name: e.target.value })} /></td>
            <td><input aria-label={`Section ${i + 1} weight`} className="weight" inputMode="decimal" value={r.weight} onChange={e => edit(r.key, { weight: e.target.value })} /> %</td>
            <td><select aria-label={`Section ${i + 1} add up by`} value={r.combine} onChange={e => edit(r.key, { combine: e.target.value as Combine })}><option value="percentages">Percentages</option><option value="points">Points</option></select></td>
            <td><button type="button" aria-label={`Remove section ${i + 1}`} disabled={rows.length === 1} onClick={() => setRows(rs => rs.filter(x => x.key !== r.key))}>✕</button></td></tr>)}</tbody>
          <tfoot><tr><td><button type="button" onClick={() => setRows(rs => [...rs, { key: nextKey.current++, name: '', weight: '', combine: 'percentages' }])}>+ Add section</button></td><td colSpan={3}>Total {Math.round(total * 100) / 100}%</td></tr></tfoot></table>
        <p className="hint"><b>Percentages:</b> every assignment in the section counts the same. <b>Points:</b> bigger assignments count more.</p>
      </>}
      {mode && assignments.length > 0 && <>
        <h4>Assignments</h4>
        <div className="bar-row"><label>Missing work counts as <input className="weight" inputMode="decimal" aria-label="Missing work counts as, for all" placeholder={sameMissing ? '' : 'mixed'} value={sameMissing ? missing[assignments[0]] : ''} onChange={e => setMissing(Object.fromEntries(assignments.map(a => [a, e.target.value])))} /> % for every assignment</label><span className="hint">Blank: not counted.</span></div>
        <table><thead><tr><th>Assignment</th>{sectioned && <th>Section</th>}<th>Missing counts as</th><th>Assignment curve</th></tr></thead>
          <tbody>{assignments.map(a => <tr key={a}><td>{a}</td>
            {sectioned && <td><select aria-label={`Section for ${a}`} value={rows.some(r => r.key === picked[a]) ? picked[a] : ''} onChange={e => setPicked(p => ({ ...p, [a]: Number(e.target.value) }))}>
              <option value="" disabled>Pick a section</option>{rows.map((r, i) => <option key={r.key} value={r.key}>{r.name.trim() || `Section ${i + 1}`}</option>)}</select></td>}
            <td><input className="weight" inputMode="decimal" aria-label={`Missing work for ${a}`} value={missing[a]} onChange={e => setMissing(m => ({ ...m, [a]: e.target.value }))} /> %</td>
            <td>{curveCell(a, curves[a], () => setCurves(c => ({ ...c, [a]: undefined })))}</td></tr>)}</tbody></table>
        <h4>Course curve</h4>
        <div className="bar-row">{curveCell(null, finalCurve, () => setFinalCurve(undefined))}<span className="hint">On final grades, on top of any assignment curves.</span></div>
      </>}
      <footer><span className="notice">{error || problem}</span><button type="button" onClick={onClose}>Cancel</button><button type="submit" className="primary" disabled={!!problem || busy}>{isNew ? 'Create' : 'Save'}</button></footer>
    </form>
  </Modal>;
}

// A new assignment in a course with several sections has to say which one it's in.
export function SectionDialog({ assignment, sections, onSave, onClose }: { assignment: string; sections: string[]; onSave: (section: string) => Save; onClose: () => void }) {
  const [error, setError] = useState('');
  return <Modal title={`Which section is ${assignment} in?`} onClose={onClose}>
    <div className="bar-row">{sections.map(s => <button key={s} onClick={async () => setError(await onSave(s) ?? '')}>{s}</button>)}</div>
    <footer><span className="notice">{error}</span><button onClick={onClose}>Cancel</button></footer>
  </Modal>;
}

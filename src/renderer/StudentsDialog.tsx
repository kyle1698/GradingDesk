// Edits a class list by hand, instead of importing a CSV. IDs of students already in the class are fixed:
// their PDFs and grades are filed under the ID, so a different ID is a different student.
import { useRef, useState } from 'react';
import { validateName } from '../core/names';
import type { ManifestEntry } from '../core/types';
import { Modal } from './Modal';
import { Why, bad } from './Why';

type Row = ManifestEntry & { key: number; old: boolean };
type Props = { className: string; students: ManifestEntry[]; elsewhere: Map<string, string>; onSave: (entries: ManifestEntry[]) => Promise<string | null>; onClose: () => void }; // elsewhere: lowercase ID to the class that has it. onSave: an error to show, or null

export function StudentsDialog({ className, students, elsewhere, onSave, onClose }: Props) {
  const nextKey = useRef(students.length + 1); const blank = (key: number): Row => ({ key, student_id: '', name: '', old: false });
  const [rows, setRows] = useState<Row[]>(() => [...students.map((s, key) => ({ ...s, key, old: true })), blank(students.length)]);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const edit = (key: number, change: Partial<Row>) => { setError(''); setRows(rs => rs.map(r => r.key === key ? { ...r, ...change } : r)); };
  const add = () => setRows(rs => [...rs, blank(nextKey.current++)]);
  const filled = rows.map(r => ({ ...r, student_id: r.student_id.trim(), name: r.name.trim() })).filter(r => r.student_id || r.name);
  const problem = (row: Row): string | null => {
    const id = row.student_id.trim(), same = (r: Row) => r.student_id.trim().toLowerCase() === id.toLowerCase();
    if (!id) return row.name.trim() ? 'Needs an ID.' : null;
    if (rows.find(same)!.key !== row.key) return `${id} is already in this list.`;
    if (row.old) return null;
    const other = elsewhere.get(id.toLowerCase()); if (other) return `${id} is already in ${other}. A student can only be in one class.`;
    return validateName(id) ? "Can't be used, because PDFs are named with the ID." : null;
  };
  const wrong = rows.some(problem);
  const save = async () => { setBusy(true); const e = await onSave(filled.map(({ student_id, name }) => ({ student_id, name }))); setBusy(false); if (e) setError(e); };
  return <Modal title={`Students in ${className}`} onClose={onClose}><form onSubmit={e => { e.preventDefault(); if (!wrong && !busy) void save(); }}>
    <p className="hint">Each PDF is matched to a student by ID, like 001.pdf. To fix an ID, remove the student and add them again.</p>
    <div className="student-rows"><table><thead><tr><th>ID</th><th>Name</th><th /></tr></thead>
      <tbody>{rows.map((r, i) => { const why = problem(r); return <tr key={r.key}>
        <td>{r.old ? r.student_id : <input aria-label={`ID ${i + 1}`} className={bad(why)} value={r.student_id} onChange={e => edit(r.key, { student_id: e.target.value })} />}<Why text={why} /></td>
        <td><input aria-label={`Name ${i + 1}`} value={r.name} onChange={e => edit(r.key, { name: e.target.value })} onKeyDown={e => { if (e.key !== 'Enter' || i !== rows.length - 1 || !r.student_id.trim()) return; e.preventDefault(); add(); const body = e.currentTarget.closest('tbody')!; setTimeout(() => body.querySelector<HTMLInputElement>('tr:last-child input')?.focus()); }} /></td>
        <td><button type="button" aria-label={`Remove ${r.student_id || `row ${i + 1}`}`} onClick={() => { setError(''); setRows(rs => rs.filter(x => x.key !== r.key)); }}>✕</button></td></tr>; })}</tbody></table></div>
    <button type="button" onClick={add}>+ Add student</button>
    <footer><Why text={error} /><span className="hint">{filled.length} student(s)</span><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={wrong || busy}>Save</button></footer>
  </form></Modal>;
}

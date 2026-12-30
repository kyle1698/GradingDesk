// The optional calendar date for one linked class + assignment. Informational only; it never sets late flags.
import { useState } from 'react';
import { Modal } from './Modal';
import { Why } from './Why';

type Props = { className: string; assignment: string; due: string | null; onSave: (date: string | null) => Promise<string | null>; onClose: () => void };
export function DueDateDialog({ className, assignment, due, onSave, onClose }: Props) {
  const [date, setDate] = useState(due ?? ''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const save = async (value: string | null) => { setBusy(true); const e = await onSave(value); setBusy(false); if (e) setError(e); };
  return <Modal title={`Due date: ${assignment} — ${className}`} onClose={onClose}><form onSubmit={e => { e.preventDefault(); if (!busy) void save(date || null); }}>
    <label>Due date <input autoFocus type="date" aria-label="Due date" value={date} onChange={e => { setDate(e.target.value); setError(''); }} /></label>
    <p className="hint">For reference only. This doesn't mark anyone late or change grades.</p>
    <footer><Why text={error} />{due && <button type="button" disabled={busy} onClick={() => void save(null)}>Remove date</button>}<button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={busy}>Save</button></footer>
  </form></Modal>;
}

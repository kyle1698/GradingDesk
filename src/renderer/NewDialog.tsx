// Names a new class (which can bring its students from a manifest, a CSV file) or assignment (which also picks its section), and moves an assignment to another section.
import { useState } from 'react';
import { validateName } from '../core/names';
import { Modal } from './Modal';
import { SectionTag } from './SectionTag';
import { Why, bad } from './Why';

type Save = Promise<string | null>; // an error to show in the dialog, or null when done
type Sections = { name: string }[]; // empty when there's nothing to choose
function SectionPicker({ sections, value, onChange }: { sections: Sections; value: string; onChange: (s: string) => void }) {
  return <div className="pick-section" role="radiogroup" aria-label="Section">{sections.map(s => <label key={s.name}><input type="radio" name="section" autoFocus={s.name === value} checked={s.name === value} onChange={() => onChange(s.name)} /> <SectionTag name={s.name} sections={sections} /></label>)}</div>;
}

export type StudentCsv = { file: string; text: string; count: number; notes: string[]; problem: string | null }; // problem: why it can't be used
type NewProps = { kind: 'class' | 'assignment'; taken: string[]; sections: Sections; pickCsv: () => Promise<StudentCsv | null>; onSave: (name: string, section: string, csv?: string) => Save; onClose: () => void };
export function NewDialog({ kind, taken, sections, pickCsv, onSave, onClose }: NewProps) {
  const [csv, setCsv] = useState<StudentCsv | null>(null);
  const [name, setName] = useState(''); const [section, setSection] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const trimmed = name.trim(), wrong = trimmed && (taken.some(t => t.toLowerCase() === trimmed.toLowerCase()) ? `There's already ${kind === 'class' ? 'a class' : 'an assignment'} named ${trimmed}.` : validateName(trimmed));
  const ready = trimmed && !wrong && !csv?.problem && (section || !sections.length);
  return <Modal title={`New ${kind}`} onClose={onClose}><form onSubmit={async e => { e.preventDefault(); if (!ready || busy) return; setBusy(true); const err = await onSave(trimmed, section, csv?.text); setBusy(false); if (err) setError(err); }}>
    <label className="field">Name <input autoFocus aria-label="Name" className={bad(wrong || error)} value={name} onChange={e => { setName(e.target.value); setError(''); }} /><Why text={wrong || error} /></label>
    {sections.length > 0 && <div className="field">Section <SectionPicker sections={sections} value={section} onChange={setSection} /></div>}
    {kind === 'class' && <div className="field">Students <span className="hint">(optional, you can add them later)</span>
      <div className="bar-row"><button type="button" className={bad(csv?.problem)} onClick={async () => { const picked = await pickCsv(); if (picked) { setCsv(picked); setError(''); } }}>{csv ? 'Choose another manifest' : 'Import manifest'}</button>
        {csv ? <><span>{csv.file}{!csv.problem && `: ${csv.count} student(s)`}</span><button type="button" aria-label="Remove manifest" onClick={() => setCsv(null)}>✕</button></> : <span className="hint">A CSV file with the columns student_id,name</span>}</div>
      <Why text={csv?.problem} />{csv?.notes.map((n, i) => <div key={i} className="needs-note">{n}</div>)}</div>}
    <footer><span /><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={!ready || busy}>Create</button></footer>
  </form></Modal>;
}

export function MoveDialog({ assignment, current, sections, onSave, onClose }: { assignment: string; current: string; sections: Sections; onSave: (section: string) => Save; onClose: () => void }) {
  const [section, setSection] = useState(current); const [error, setError] = useState('');
  return <Modal title={`Which section is ${assignment} in?`} onClose={onClose}><form onSubmit={async e => { e.preventDefault(); setError(await onSave(section) ?? ''); }}>
    <SectionPicker sections={sections} value={section} onChange={setSection} />
    <footer><Why text={error} /><span /><button type="button" onClick={onClose}>Cancel</button><button className="primary" disabled={!section || section === current}>Save</button></footer>
  </form></Modal>;
}

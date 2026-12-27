// Names a new class or assignment (which also picks its section), and moves an assignment to another section.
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

export function NewDialog({ kind, taken, sections, onSave, onClose }: { kind: 'class' | 'assignment'; taken: string[]; sections: Sections; onSave: (name: string, section: string) => Save; onClose: () => void }) {
  const [name, setName] = useState(''); const [section, setSection] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const trimmed = name.trim(), wrong = trimmed && (taken.some(t => t.toLowerCase() === trimmed.toLowerCase()) ? `There's already ${kind === 'class' ? 'a class' : 'an assignment'} named ${trimmed}.` : validateName(trimmed));
  const ready = trimmed && !wrong && (section || !sections.length);
  return <Modal title={`New ${kind}`} onClose={onClose}><form onSubmit={async e => { e.preventDefault(); if (!ready || busy) return; setBusy(true); const err = await onSave(trimmed, section); setBusy(false); if (err) setError(err); }}>
    <label className="field">Name <input autoFocus aria-label="Name" className={bad(wrong || error)} value={name} onChange={e => { setName(e.target.value); setError(''); }} /><Why text={wrong || error} /></label>
    {sections.length > 0 && <div className="field">Section <SectionPicker sections={sections} value={section} onChange={setSection} /></div>}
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

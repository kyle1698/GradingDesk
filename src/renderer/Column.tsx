import { useState, type ReactNode, type Ref } from 'react';
type RowAction = { label: string; className?: string; onClick: (name: string) => void };
type Props = {
  title: string; createLabel: string; items: string[]; selected: string; width: number; colRef: Ref<HTMLDivElement>;
  onSelect: (name: string, e: React.MouseEvent) => void; onCreate: (name: string) => void; onDelete: (name: string) => void; onRename: (from: string, to: string) => void;
  disabled?: boolean; badges?: Record<string, number>; greyed?: Set<string>; bulk?: Set<string>; rowAction?: (name: string) => RowAction; extra?: ReactNode;
};
export function Column({ title, createLabel, items, selected, width, colRef, onSelect, onCreate, onDelete, onRename, disabled, badges, greyed, bulk, rowAction, extra }: Props) {
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<string | null>(null); const [editDraft, setEditDraft] = useState('');
  const [menu, setMenu] = useState<{ name: string; x: number; y: number } | null>(null);
  const startRename = (name: string) => { setEditing(name); setEditDraft(name); setMenu(null); };
  const commitRename = (name: string) => { const to = editDraft.trim(); setEditing(null); if (to && to !== name) onRename(name, to); };
  const create = () => { const name = draft.trim(); if (!name || disabled) return; onCreate(name); setDraft(''); };
  return <div className="nav-col" ref={colRef} style={{ flex: `0 0 ${width}px` }}>
    <div className="col-head">{title} <span className="badge">{items.length}</span></div>
    <ul className="col-list">{items.map(n => {
      const action = rowAction?.(n);
      return <li key={n} className={`${n === selected ? 'sel' : ''}${greyed?.has(n) ? ' greyed' : ''}${bulk?.has(n) ? ' bulk' : ''}`}>
        {editing === n
          ? <input autoFocus value={editDraft} onChange={e => setEditDraft(e.target.value)} onBlur={() => commitRename(n)} onKeyDown={e => { if (e.key === 'Enter') commitRename(n); if (e.key === 'Escape') setEditing(null); }} />
          : <button className="row-btn" onClick={e => onSelect(n, e)} onDoubleClick={() => startRename(n)}>{n}{badges?.[n] != null && <span className="badge">{badges[n]} graded</span>}</button>}
        {action && <button className={`icon-btn ${action.className ?? ''}`} aria-label={`${action.label} ${n}`} onClick={() => action.onClick(n)}>{action.label}</button>}
        <button className="icon-btn" aria-label={`${title} actions for ${n}`} onClick={e => { const r = e.currentTarget.getBoundingClientRect(); setMenu(m => m?.name === n ? null : { name: n, x: r.left, y: r.bottom + 2 }); }}>⋯</button>
      </li>;
    })}</ul>
    {menu && <><div className="click-away" onClick={() => setMenu(null)} /><div className="menu" style={{ left: menu.x, top: menu.y }}><button onClick={() => startRename(menu.name)}>Rename</button><button onClick={() => { setMenu(null); onDelete(menu.name); }}>Delete</button></div></>}
    <footer className="col-footer"><input placeholder={createLabel} value={draft} disabled={disabled} onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') create(); }} /><button disabled={disabled} onClick={create}>+ New</button>{extra}</footer>
  </div>;
}

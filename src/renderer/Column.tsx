// One navigator column. Leave out onNew, onRename or onDelete to hide that control.
import { validateName } from '../core/names';
import { Why, bad } from './Why';
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
type RowAction = { label: string; className?: string; onClick: (name: string) => void };
type Props = {
  title: string; items: string[]; selected: string; width: number; colRef: Ref<HTMLDivElement>; onSelect: (name: string, e: React.MouseEvent) => void;
  newLabel?: string; onNew?: () => void; onDelete?: (name: string) => void; onRename?: (from: string, to: string) => void;
  label?: (name: string) => string; badge?: (name: string) => ReactNode; empty?: string;
  disabled?: boolean; greyed?: Set<string>; bulk?: Set<string>; rowAction?: (name: string) => RowAction; menuItem?: { label: string; onClick: (name: string) => void }; headExtra?: ReactNode; extra?: ReactNode; // headExtra: next to the title. extra: at the bottom
};
export function Column({ title, items, selected, width, colRef, onSelect, newLabel, onNew, onDelete, onRename, label, badge, empty, disabled, greyed, bulk, rowAction, menuItem, headExtra, extra }: Props) {
  const [editing, setEditing] = useState<string | null>(null); const [editDraft, setEditDraft] = useState('');
  const [menu, setMenu] = useState<{ name: string; x: number; y: number } | null>(null);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => { list.current?.querySelector('li.sel')?.scrollIntoView({ block: 'nearest' }); }, [selected]);
  const startRename = (name: string) => { if (!onRename) return; setEditing(name); setEditDraft(name); setMenu(null); };
  const renameProblem = (name: string) => { const to = editDraft.trim(); return !to || to === name ? null : items.some(i => i !== name && i.toLowerCase() === to.toLowerCase()) ? `${to} already exists.` : validateName(to); };
  const commitRename = (name: string) => { const to = editDraft.trim(); if (renameProblem(name)) return; setEditing(null); if (to && to !== name) onRename?.(name, to); };
  return <div className="nav-col" ref={colRef} style={{ flex: `0 0 ${width}px` }}>
    <div className="col-head"><span>{title}</span> <span className="badge">{items.length}</span>{headExtra}</div>
    <ul className="col-list" ref={list}>{!items.length && empty && <li className="empty">{empty}</li>}{items.map(n => {
      const action = rowAction?.(n);
      return <li key={n} className={`${n === selected ? 'sel' : ''}${greyed?.has(n) ? ' greyed' : ''}${bulk?.has(n) ? ' bulk' : ''}`}>
        {editing === n
          ? <span className="rename"><input autoFocus className={bad(renameProblem(n))} value={editDraft} onChange={e => setEditDraft(e.target.value)} onBlur={() => renameProblem(n) ? setEditing(null) : commitRename(n)} onKeyDown={e => { if (e.key === 'Enter') commitRename(n); if (e.key === 'Escape') setEditing(null); }} /><Why text={renameProblem(n)} /></span>
          : <button className="row-btn" onClick={e => onSelect(n, e)} onDoubleClick={() => startRename(n)}>{label ? label(n) : n}</button>}
        {badge?.(n)}
        {action && <button className={`icon-btn ${action.className ?? ''}`} aria-label={`${action.label} ${n}`} onClick={() => action.onClick(n)}>{action.label}</button>}
        {(onRename || onDelete) && <button className="icon-btn" aria-label={`${title} actions for ${n}`} onClick={e => { const r = e.currentTarget.getBoundingClientRect(); setMenu(m => m?.name === n ? null : { name: n, x: r.left, y: r.bottom + 2 }); }}>⋯</button>}
      </li>;
    })}</ul>
    {menu && <><div className="click-away" onClick={() => setMenu(null)} /><div className="menu" style={{ left: menu.x, top: menu.y }}>{onRename && <button onClick={() => startRename(menu.name)}>Rename</button>}{menuItem && <button onClick={() => { setMenu(null); menuItem.onClick(menu.name); }}>{menuItem.label}</button>}{onDelete && <button onClick={() => { setMenu(null); onDelete(menu.name); }}>Delete</button>}</div></>}
    <footer className="col-footer">{onNew && <button disabled={disabled} onClick={onNew}>+ New {newLabel}</button>}{extra}</footer>
  </div>;
}

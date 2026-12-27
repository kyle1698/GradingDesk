// One key page with its question boxes on top. While `drawing`, dragging draws a box. While `editing` a question,
// its box can be moved or resized and the others are dimmed. Otherwise the page is only shown.
import { useState } from 'react';
import { adjustRegion, isDrawn, MIN_SIZE } from '../core/regions';
import type { Question, Region } from '../core/types';
const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const pct = (n: number) => `${n * 100}%`;
const boxStyle = (r: Region) => ({ left: pct(r.x), top: pct(r.y), width: pct(r.width), height: pct(r.height) });
type Drag = { x0: number; y0: number; x1: number; y1: number; handle?: string }; // handle: which part of the edited box is held, or 'move'
const toRegion = (d: Drag): Region => ({ x: Math.min(d.x0, d.x1), y: Math.min(d.y0, d.y1), width: Math.abs(d.x1 - d.x0), height: Math.abs(d.y1 - d.y0) });
type Props = { image: string; page: number; questions: Question[]; drawing: string; editing: string; onDraw: (r: Region) => void; onAdjust: (r: Region) => void }; // drawing, editing: a question's ID, or ''

export function KeyPage({ image, page, questions, drawing, editing, onDraw, onAdjust }: Props) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const point = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect(); const clamp = (n: number) => Math.min(1, Math.max(0, n));
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  };
  const here = questions.filter(isDrawn).filter(q => q.page === page);
  const moved = (r: Region, d: Drag) => adjustRegion(r, d.handle!, d.x1 - d.x0, d.y1 - d.y0);
  const start = (e: React.PointerEvent) => {
    const handle = (e.target as HTMLElement).closest<HTMLElement>('[data-handle]')?.dataset.handle; if (e.button !== 0 || !(drawing || editing && handle)) return;
    e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); const p = point(e); setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y, handle: drawing ? undefined : handle });
  };
  const finish = (e: React.PointerEvent) => {
    if (!drag) return; const p = point(e), d = { ...drag, x1: p.x, y1: p.y }; setDrag(null);
    if (d.handle) { const q = here.find(q => q.id === editing); if (q && (d.x0 !== d.x1 || d.y0 !== d.y1)) onAdjust(moved(q.region, d)); return; }
    const region = toRegion(d); if (region.width >= MIN_SIZE && region.height >= MIN_SIZE) onDraw(region); // smaller is a stray click
  };
  return <div className={`key-page ${drawing ? 'drawing' : ''} ${editing ? 'editing' : ''}`} onPointerDown={start}
    onPointerMove={e => { if (drag) { const p = point(e); setDrag({ ...drag, x1: p.x, y1: p.y }); } }}
    onPointerUp={finish} onPointerCancel={() => setDrag(null)}>
    <img src={image} alt={`key page ${page}`} draggable={false} />
    {here.map(q => { const mine = q.id === editing; return <div key={q.id} data-question={q.id} data-handle={mine ? 'move' : undefined} className={`q-box ${q.id === drawing ? 'redrawing' : ''} ${mine ? 'edited' : ''}`} style={boxStyle(mine && drag?.handle ? moved(q.region, drag) : q.region)}>
      <span>{q.id}</span>{mine && HANDLES.map(h => <i key={h} data-handle={h} className={`handle ${h}`} />)}</div>; })}
    {drag && !drag.handle && <div className="q-box drawing" style={boxStyle(toRegion(drag))} />}
  </div>;
}

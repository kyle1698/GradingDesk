// One key page with its question boxes on top. While `drawing`, dragging draws a box; otherwise the page is only shown.
import { useState } from 'react';
import type { Question, Region } from '../core/types';
const MIN_SIZE = 0.01; // smaller than 1% of the page is a stray click, not a box
const pct = (n: number) => `${n * 100}%`;
const boxStyle = (r: Region) => ({ left: pct(r.x), top: pct(r.y), width: pct(r.width), height: pct(r.height) });
type Drag = { x0: number; y0: number; x1: number; y1: number };
const toRegion = (d: Drag): Region => ({ x: Math.min(d.x0, d.x1), y: Math.min(d.y0, d.y1), width: Math.abs(d.x1 - d.x0), height: Math.abs(d.y1 - d.y0) });

export function KeyPage({ image, page, questions, drawing, redrawing, onDraw }: { image: string; page: number; questions: Question[]; drawing: boolean; redrawing: string; onDraw: (r: Region) => void }) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const point = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect(); const clamp = (n: number) => Math.min(1, Math.max(0, n));
    return { x: clamp((e.clientX - r.left) / r.width), y: clamp((e.clientY - r.top) / r.height) };
  };
  const finish = (e: React.PointerEvent) => {
    if (!drag) return; const p = point(e); const region = toRegion({ ...drag, x1: p.x, y1: p.y }); setDrag(null);
    if (region.width >= MIN_SIZE && region.height >= MIN_SIZE) onDraw(region);
  };
  return <div className={`key-page ${drawing ? 'drawing' : ''}`}
    onPointerDown={e => { if (!drawing || e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); const p = point(e); setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }); }}
    onPointerMove={e => { if (drag) { const p = point(e); setDrag({ ...drag, x1: p.x, y1: p.y }); } }}
    onPointerUp={finish} onPointerCancel={() => setDrag(null)}>
    <img src={image} alt={`key page ${page}`} draggable={false} />
    {questions.filter(q => q.page === page).map(q => <div key={q.id} data-question={q.id} className={`q-box ${q.id === redrawing ? 'redrawing' : ''}`} style={boxStyle(q.region)}><span>{q.id}</span></div>)}
    {drag && <div className="q-box drawing" style={boxStyle(toRegion(drag))} />}
  </div>;
}

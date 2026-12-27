// Shows part of a page. Drag to move, pinch or use the buttons to zoom, so nothing outside the crop is out of reach.
// With `marking`, the pen draws and the eraser removes whole strokes. Strokes are kept in original-page positions (see core/marks).
import { useEffect, useRef, useState } from 'react';
import type { Region } from '../core/types';
import { PEN_WIDTH, distanceTo, type Stroke } from '../core/marks';
export type View = { page: HTMLCanvasElement; box: Region; outline?: Point[]; pageNo?: number; toPage?: Map2; fromPage?: Map2 }; // positions are 0-1 of `page`; the maps lead to the original page and default to no change
export type Tool = 'move' | 'pen' | 'erase';
export type Marking = { tool: Tool; strokes: Stroke[]; onAdd: (s: Stroke) => void; onErase: (s: Stroke[]) => void };
type Point = [number, number]; type Map2 = (x: number, y: number) => Point;
const same: Map2 = (x, y) => [x, y], INK = '#d81414', ERASER = 12; // eraser reach in screen pixels
type Frame = { x: number; y: number; zoom: number }; // page pixel at the center, and screen pixels per page pixel

export function Viewer({ view, label, marking }: { view: View; label: string; marking?: Marking }) {
  const holder = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  // room: height left for the picture between the heading and the points bar
  const [width, setWidth] = useState(0); const [room, setRoom] = useState(500); const [moved, setMoved] = useState<Frame | null>(null); const drag = useRef<{ x: number; y: number } | null>(null);
  const [live, setLive] = useState<Point[] | null>(null); // the stroke being drawn, in view positions
  const { page, box, outline, pageNo = 1, toPage = same, fromPage = same } = view; const tool = marking?.tool ?? 'move';
  const shown = useRef({ view, points: new WeakMap<Stroke, Point[]>() }); if (shown.current.view !== view) shown.current = { view, points: new WeakMap() }; // converting is slow, so each stroke is converted once
  const onView = (s: Stroke) => { let p = shown.current.points.get(s); if (!p) { p = s.points.map(([x, y]) => fromPage(x, y)); shown.current.points.set(s, p); } return p; };
  const mine = (marking?.strokes ?? []).filter(s => s.page === pageNo);
  const bw = box.width * page.width, bh = box.height * page.height;
  const height = Math.max(120, Math.min(width * bh / bw, box.height >= 0.9 ? Infinity : room));
  const home: Frame = { x: (box.x + box.width / 2) * page.width, y: (box.y + box.height / 2) * page.height, zoom: Math.min(width / bw, height / bh) };
  const frame = moved ?? home;
  useEffect(() => setMoved(null), [view]);
  useEffect(() => {
    const el = holder.current!, bench = el.closest('.workbench')!; const measure = () => { setWidth(el.clientWidth); setRoom(Math.max(200, bench.clientHeight - 165)); };
    const o = new ResizeObserver(measure); o.observe(el); o.observe(bench); return () => o.disconnect();
  }, []);
  const clamp = (f: Frame): Frame => { const min = Math.min(home.zoom, width / page.width, height / page.height); return { x: Math.min(page.width, Math.max(0, f.x)), y: Math.min(page.height, Math.max(0, f.y)), zoom: Math.min(home.zoom * 8, Math.max(min, f.zoom)) }; };
  const zoomBy = (k: number, px = width / 2, py = height / 2) => setMoved(m => { // keeps the point under the cursor still
    const f = m ?? home, next = clamp({ ...f, zoom: f.zoom * k }), dx = px - width / 2, dy = py - height / 2;
    return clamp({ zoom: next.zoom, x: f.x + dx / f.zoom - dx / next.zoom, y: f.y + dy / f.zoom - dy / next.zoom });
  });
  const zoomRef = useRef(zoomBy); zoomRef.current = zoomBy;
  useEffect(() => { // React's wheel handler can't stop the page from zooming
    const el = holder.current!; const wheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); const r = el.getBoundingClientRect(); zoomRef.current(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top); };
    el.addEventListener('wheel', wheel, { passive: false }); return () => el.removeEventListener('wheel', wheel);
  }, []);
  useEffect(() => {
    const c = canvas.current!; if (!width) return; const dpr = window.devicePixelRatio, ctx = c.getContext('2d')!;
    c.width = Math.round(width * dpr); c.height = Math.round(height * dpr);
    const z = frame.zoom * dpr; ctx.setTransform(z, 0, 0, z, c.width / 2 - frame.x * z, c.height / 2 - frame.y * z);
    ctx.imageSmoothingQuality = 'high'; ctx.drawImage(page, 0, 0);
    if (outline) { ctx.beginPath(); for (const [x, y] of outline) ctx.lineTo(x * page.width, y * page.height); ctx.closePath(); ctx.strokeStyle = '#0a6cff'; ctx.lineWidth = 3 / frame.zoom; ctx.setLineDash([10 / frame.zoom, 7 / frame.zoom]); ctx.stroke(); ctx.setLineDash([]); }
    ctx.strokeStyle = INK; ctx.lineWidth = PEN_WIDTH * page.width; ctx.lineCap = ctx.lineJoin = 'round';
    for (const pts of [...mine.map(onView), ...(live ? [live] : [])]) { ctx.beginPath(); for (const [x, y] of pts) ctx.lineTo(x * page.width, y * page.height); if (pts.length === 1) ctx.lineTo(pts[0][0] * page.width + 0.1, pts[0][1] * page.height); ctx.stroke(); }
  }, [marking?.strokes, live, page, outline, width, height, frame.x, frame.y, frame.zoom]);
  const positionOf = (e: { clientX: number; clientY: number }): Point => { const r = canvas.current!.getBoundingClientRect(); return [(frame.x + (e.clientX - r.left - width / 2) / frame.zoom) / page.width, (frame.y + (e.clientY - r.top - height / 2) / frame.zoom) / page.height]; };
  const eraseAt = (p: Point) => {
    const reach = ERASER / frame.zoom / page.width; const hit = mine.filter(s => distanceTo({ page: pageNo, points: onView(s) }, p, page.height / page.width) < reach);
    if (hit.length) marking!.onErase(hit);
  };
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY };
    if (tool === 'pen') setLive([positionOf(e)]); else if (tool === 'erase') eraseAt(positionOf(e));
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    if (tool === 'erase') { eraseAt(positionOf(e)); return; }
    if (tool === 'pen') { const more = (e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent]).map(positionOf); setLive(l => l && [...l, ...more]); return; }
    const dx = e.clientX - d.x, dy = e.clientY - d.y; drag.current = { x: e.clientX, y: e.clientY };
    setMoved(m => { const f = m ?? home; return clamp({ ...f, x: f.x - dx / f.zoom, y: f.y - dy / f.zoom }); });
  };
  const up = () => {
    drag.current = null; if (!live) return; setLive(null);
    const near = 0.7 / frame.zoom / page.width, kept = [live[0]]; // drop points closer than about a pixel
    live.forEach((p, i) => { const l = kept[kept.length - 1]; if (Math.hypot(p[0] - l[0], p[1] - l[1]) > near || (i > 0 && i === live.length - 1)) kept.push(p); });
    marking!.onAdd({ page: pageNo, points: kept.map(([x, y]) => toPage(x, y).map(n => Math.round(n * 1e5) / 1e5) as Point) });
  };
  return <div className={`viewer ${tool}`} ref={holder}>
    <canvas ref={canvas} role="img" aria-label={label} style={{ width: '100%', height }}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; setLive(null); }} />
    <div className="viewer-tools"><button type="button" aria-label={`Zoom out ${label}`} onClick={() => zoomBy(1 / 1.3)}>−</button><button type="button" aria-label={`Zoom in ${label}`} onClick={() => zoomBy(1.3)}>+</button>{moved && <button type="button" onClick={() => setMoved(null)}>Reset</button>}</div>
  </div>;
}

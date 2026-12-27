// Shows part of a page. Drag to move, pinch or use the buttons to zoom, so nothing outside the crop is out of reach.
import { useEffect, useRef, useState } from 'react';
import type { Region } from '../core/types';
export type View = { page: HTMLCanvasElement; box: Region; outline?: [number, number][] }; // positions are 0-1 of the page
type Frame = { x: number; y: number; zoom: number }; // page pixel at the center, and screen pixels per page pixel

export function Viewer({ view, label }: { view: View; label: string }) {
  const holder = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0); const [moved, setMoved] = useState<Frame | null>(null); const drag = useRef<{ x: number; y: number } | null>(null);
  const { page, box, outline } = view; const bw = box.width * page.width, bh = box.height * page.height;
  const height = Math.max(120, Math.min(width * bh / bw, window.innerHeight * (box.height >= 0.9 ? 1.2 : 0.6)));
  const home: Frame = { x: (box.x + box.width / 2) * page.width, y: (box.y + box.height / 2) * page.height, zoom: Math.min(width / bw, height / bh) };
  const frame = moved ?? home;
  useEffect(() => setMoved(null), [view]);
  useEffect(() => { const o = new ResizeObserver(([e]) => setWidth(e.contentRect.width)); o.observe(holder.current!); return () => o.disconnect(); }, []);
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
    if (outline) { ctx.beginPath(); for (const [x, y] of outline) ctx.lineTo(x * page.width, y * page.height); ctx.closePath(); ctx.strokeStyle = '#0a6cff'; ctx.lineWidth = 3 / frame.zoom; ctx.setLineDash([10 / frame.zoom, 7 / frame.zoom]); ctx.stroke(); }
  }, [page, outline, width, height, frame.x, frame.y, frame.zoom]);
  return <div className="viewer" ref={holder}>
    <canvas ref={canvas} role="img" aria-label={label} style={{ width: '100%', height }}
      onPointerDown={e => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY }; }}
      onPointerMove={e => { const d = drag.current; if (!d) return; const dx = e.clientX - d.x, dy = e.clientY - d.y; drag.current = { x: e.clientX, y: e.clientY }; setMoved(m => { const f = m ?? home; return clamp({ ...f, x: f.x - dx / f.zoom, y: f.y - dy / f.zoom }); }); }}
      onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} />
    <div className="viewer-tools"><button type="button" aria-label={`Zoom out ${label}`} onClick={() => zoomBy(1 / 1.3)}>−</button><button type="button" aria-label={`Zoom in ${label}`} onClick={() => zoomBy(1.3)}>+</button>{moved && <button type="button" onClick={() => setMoved(null)}>Reset</button>}</div>
  </div>;
}

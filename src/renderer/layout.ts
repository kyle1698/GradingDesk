// Navigator sizing: draggable height and three column widths, saved in localStorage.
import { useCallback, useEffect, useRef, useState } from 'react';
const MIN = 160, HANDLES = 10, STORE = 'GradeDesk.layout';
type Layout = { navHeight: number; colWidths: number[] };

// The first two columns keep their widths where possible; the last takes the remainder.
function fitWidths(raw: unknown[], avail: number): number[] {
  if (avail < 3 * MIN) return [avail / 3, avail / 3, avail / 3];
  const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : Math.floor(avail / 3); };
  const w0 = Math.min(Math.max(MIN, num(raw[0])), avail - 2 * MIN);
  const w1 = Math.min(Math.max(MIN, num(raw[1])), avail - w0 - MIN);
  return [w0, w1, avail - w0 - w1];
}
const fitHeight = (h: unknown) => Math.min(Math.max(MIN, Number(h) || 280), Math.max(MIN, Math.floor(window.innerHeight / 2)));
const fit = (l: any, width: number): Layout => ({ navHeight: fitHeight(l?.navHeight), colWidths: fitWidths(Array.isArray(l?.colWidths) ? l.colWidths : [], width - HANDLES) });
function stored(): unknown {
  try { return JSON.parse(localStorage.getItem(STORE) ?? '{}'); }
  catch (e) { console.warn('Saved layout was unreadable; using the default.', e); return {}; } // cosmetic only
}
function onDrag(move: (e: MouseEvent) => void, done: (e: MouseEvent) => void) {
  const up = (e: MouseEvent) => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); done(e); };
  window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
}

export function useLayout(setMinWidth: (px: number) => void) {
  const navRef = useRef<HTMLDivElement>(null); const colRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [layout, setLayout] = useState(() => fit(stored(), window.innerWidth));
  const latest = useRef(layout); latest.current = layout;
  const navWidth = () => navRef.current?.clientWidth ?? window.innerWidth;
  const save = useCallback((l: Layout) => { const next = fit(l, navWidth()); setLayout(next); localStorage.setItem(STORE, JSON.stringify(next)); }, []);
  const reset = useCallback(() => save({ navHeight: 280, colWidths: [] }), [save]);

  const minWidth = useRef(500);
  useEffect(() => {
    const required = Math.ceil(layout.colWidths[0] + layout.colWidths[1] + MIN + HANDLES);
    if (required > minWidth.current) { minWidth.current = required; setMinWidth(required); }
  }, [layout.colWidths, setMinWidth]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const onResize = () => { setLayout(l => fit(l, navWidth())); clearTimeout(timer); timer = setTimeout(() => save(latest.current), 300); };
    window.addEventListener('resize', onResize);
    return () => { window.removeEventListener('resize', onResize); clearTimeout(timer); };
  }, [save]);

  // Drags write to the DOM directly and commit on release, to avoid a render per mouse move.
  const dragHeight = (e: React.MouseEvent) => {
    e.preventDefault(); const y = e.clientY, h = layout.navHeight; const at = (ev: MouseEvent) => fitHeight(h + ev.clientY - y);
    onDrag(ev => { if (navRef.current) navRef.current.style.height = `${at(ev)}px`; }, ev => save({ ...layout, navHeight: at(ev) }));
  };
  const dragColumn = (i: number) => (e: React.MouseEvent) => {
    e.preventDefault(); const x = e.clientX; const start = fitWidths(layout.colWidths, navWidth() - HANDLES);
    const at = (ev: MouseEvent) => {
      if (start[i] + start[i + 1] < 2 * MIN) return start;
      const d = Math.max(MIN - start[i], Math.min(start[i + 1] - MIN, ev.clientX - x));
      const w = [...start]; w[i] += d; w[i + 1] -= d; return w;
    };
    onDrag(ev => at(ev).forEach((w, k) => { const el = colRefs.current[k]; if (el) el.style.flex = `0 0 ${w}px`; }), ev => save({ ...layout, colWidths: at(ev) }));
  };
  const colRef = (i: number) => (el: HTMLDivElement | null) => { colRefs.current[i] = el; };
  return { layout, navRef, colRef, reset, dragHeight, dragColumn };
}

// The teacher's pen marks. Points are 0-1 positions on the student's original page as displayed,
// so marks stay put however the page is shown (straightened, whole or zoomed).
export interface Stroke { page: number; points: [number, number][] } // page starts at 1
export const PEN_WIDTH = 0.0035; // of the page width

export function validateMarks(doc: unknown): Stroke[] {
  const strokes = (doc as { strokes?: unknown } | null)?.strokes;
  const isPoint = (p: unknown) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
  if (!Array.isArray(strokes) || !strokes.every(s => s && Number.isInteger(s.page) && s.page >= 1 && Array.isArray(s.points) && s.points.length > 0 && s.points.every(isPoint)))
    throw new Error('Invalid marks: expected { strokes: [{ page, points: [[x, y], ...] }] }.');
  return strokes.map((s: Stroke) => ({ page: s.page, points: s.points.map(([x, y]) => [x, y]) }));
}

// Distance from p to a stroke, in page widths. aspect is page height / width.
export function distanceTo(stroke: Stroke, [px, py]: [number, number], aspect: number): number {
  let best = Infinity; const pts = stroke.points;
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[Math.min(i + 1, pts.length - 1)]; const dx = bx - ax, dy = (by - ay) * aspect, qx = px - ax, qy = (py - ay) * aspect;
    const t = Math.max(0, Math.min(1, (qx * dx + qy * dy) / (dx * dx + dy * dy || 1))); best = Math.min(best, Math.hypot(qx - t * dx, qy - t * dy));
  }
  return best;
}

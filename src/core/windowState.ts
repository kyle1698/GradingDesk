// Checks a saved window position before reusing it. Returns null when it's malformed or no longer on any screen.
export interface Bounds { x: number; y: number; width: number; height: number }
export interface WindowState { bounds: Bounds; maximized: boolean }
const GRAB = 100; // at least this much must be on screen, so the window can be reached and dragged

export function usableWindowState(saved: unknown, screens: Bounds[]): WindowState | null {
  const s = saved as WindowState | null; const b = s?.bounds;
  if (!b || ![b.x, b.y, b.width, b.height].every(Number.isInteger) || b.width <= 0 || b.height <= 0) return null;
  const visible = screens.some(d =>
    Math.min(b.x + b.width, d.x + d.width) - Math.max(b.x, d.x) >= GRAB &&
    b.y >= d.y - 1 && b.y <= d.y + d.height - GRAB); // the title bar is at the top edge
  return visible ? { bounds: { x: b.x, y: b.y, width: b.width, height: b.height }, maximized: s!.maximized === true } : null;
}

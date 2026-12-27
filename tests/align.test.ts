import { describe, it, expect } from 'vitest';
import { prepareKey, fitPage, locate, placer, type Gray } from '../src/core/align';

// A made-up worksheet: rows of random letter-like strokes and four answer boxes.
const W = 800, H = 1035;
const random = (seed: number) => () => (seed = seed * 48271 % 2147483647) / 2147483647;
function sheet(seed: number): Gray {
  const d = new Float32Array(W * H).fill(225), r = random(seed);
  const bar = (x: number, y: number, w: number, h: number) => { for (let j = y | 0; j < y + h; j++) for (let i = x | 0; i < x + w; i++) if (i >= 0 && j >= 0 && i < W && j < H) d[j * W + i] = 40; };
  for (const y of [120, 330, 560, 790]) { bar(70, y, 660, 2); bar(70, y + 190, 660, 2); bar(70, y, 2, 190); bar(730, y, 2, 190); }
  for (const y of [50, 70, 90, 135, 155, 345, 365, 575, 595, 805, 825, 1000]) for (let x = 85, end = 420 + r() * 280; x < end; x += 8 + r() * 14) { bar(x, y + r() * 3, 2, 6 + r() * 7); if (r() > 0.4) bar(x, y + r() * 11, 4 + r() * 5, 2); if (r() > 0.5) bar(x + 3 + r() * 5, y + r() * 5, 2, 4 + r() * 6); } // uneven, like real print
  return { w: W, h: H, d };
}
type Move = (x: number, y: number) => [number, number]; // photo pixel -> sheet pixel
function photo(s: Gray, back: Move, seed = 5): Gray {
  const d = new Float32Array(W * H), r = random(seed);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [u, v] = back(x, y), i = Math.round(v) * W + Math.round(u), on = u >= 0 && v >= 0 && u < W - 1 && v < H - 1;
    d[y * W + x] = (on ? s.d[i] : 90) * (0.6 + 0.4 * x / W) + r() * 8; // shadow on one side, plus grain
  }
  return { w: W, h: H, d };
}
const boxes = [120, 330, 560, 790].map(y => ({ x: 70 / W, y: y / H, width: 662 / W, height: 192 / H }));
const key = prepareKey(sheet(7));
// Worst distance, in % of page width, between where a box corner is found and where it really is.
function check(page: Gray, back: Move) {
  const fit = fitPage(key, page)!, place = placer(fit);
  return boxes.map(b => ({ sure: locate(fit, b).sure, error: Math.max(...[[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]].map(([x, y]) => { const [u, v] = place(x, y), [p, q] = back(u * W, v * H); return Math.hypot(p - x * W, q - y * H) / W * 100; })) }));
}
const tilted = (degrees: number, zoom: number, keystone: number): Move => { const a = degrees * Math.PI / 180; return (x, y) => { const p = (x - W / 2) / zoom, q = (y - H / 2) / zoom, z = 1 + keystone * q / H; return [(p * Math.cos(a) + q * Math.sin(a)) * z + W / 2, (-p * Math.sin(a) + q * Math.cos(a)) * z + H / 2]; }; };

describe('lining a photo up with the key', () => {
  it.each([['tilted', 5, 0.85, 0], ['skewed', -7, 0.8, 0.12], ['upside down', 183, 0.9, 0.03]])('%s photo', (_, degrees, zoom, keystone) => {
    const back = tilted(degrees, zoom, keystone);
    const found = check(photo(sheet(7), back), back);
    for (const r of found) expect(r.error).toBeLessThan(1);
    expect(found.filter(r => r.sure).length).toBeGreaterThanOrEqual(3); // may be cautious about one
  });
  it('curled paper: never sure and wrong', () => {
    const flat = tilted(2, 0.88, 0), back: Move = (x, y) => { const [u, v] = flat(x, y); return [u, v - 18 * Math.sin(u / W * 4)]; };
    for (const r of check(photo(sheet(7), back), back)) if (r.sure) expect(r.error).toBeLessThan(3);
  });
  it.each([['different', sheet(99)], ['blank', { w: W, h: H, d: new Float32Array(W * H).fill(225) }]])('does not trust a %s page', (_, other) => {
    const fit = fitPage(key, photo(other, tilted(2, 0.9, 0))); for (const b of boxes) expect(fit ? locate(fit, b).sure : false).toBe(false);
  }, 20000); // tries every search before giving up
});

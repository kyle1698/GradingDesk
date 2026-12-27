// Finds where a key page's printed content sits on a photographed student page, so answers can be
// cropped straight even when the photo is tilted, skewed, turned or the paper is curled.
// Assumes the student page is a print of the same sheet; handwriting may differ. Works on dark
// strokes relative to their surroundings, so shadows and paper color don't matter.
// Everything is measured in small grayscale images (see ALIGN_SIZE); inputs and outputs of
// place() are normalized 0-1 page coordinates.
import type { Region } from './types';

export const ALIGN_SIZE = 1040; // long side of the images to pass in, in pixels
export const ALIGN_VERSION = 1; // bump when results change, so saved fits are recomputed
export interface Gray { w: number; h: number; d: Float32Array }
type Point = [number, number];
type Mapping = (x: number, y: number) => Point;
export interface PageFit {
  turn: number; // quarter turns applied to the student page to make it upright
  size: [number, number, number, number]; // key w,h and upright student w,h
  flat: number[]; // homography, key pixels -> upright student pixels
  bend: [number[], number[]] | null; // smooth correction for curled paper
  useBend: boolean;
  matches: [number, number, number][]; // key x,y and how far the student page disagrees with the fit there
}

const HALF = 18, AGREE = 2.9; // patch half-size; how close a match must be to count as agreeing (pixels)

// --- images ---
function blur({ w, h, d }: Gray, r: number): Gray {
  const sum = new Float64Array((w + 1) * (h + 1)), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) { s += d[y * w + x]; sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + s; } }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const a = Math.max(0, x - r), b = Math.min(w, x + r + 1), c = Math.max(0, y - r) * (w + 1), e = Math.min(h, y + r + 1) * (w + 1);
    out[y * w + x] = (sum[e + b] - sum[c + b] - sum[e + a] + sum[c + a]) / ((b - a) * ((e - c) / (w + 1)));
  }
  return { w, h, d: out };
}
function strokes(im: Gray): Gray {
  const around = blur(im, 12).d; const d = new Float32Array(im.d.length);
  for (let i = 0; i < d.length; i++) d[i] = Math.min(60, Math.max(0, around[i] - im.d[i] - 6));
  return { w: im.w, h: im.h, d };
}
function at({ w, h, d }: Gray, x: number, y: number): number {
  const a = x | 0, b = y | 0; if (x < 0 || y < 0 || a >= w - 1 || b >= h - 1) return 0;
  const f = x - a, g = y - b, i = b * w + a;
  return (d[i] * (1 - f) + d[i + 1] * f) * (1 - g) + (d[i + w] * (1 - f) + d[i + w + 1] * f) * g;
}
function rotate(im: Gray, turn: number): Gray {
  if (!turn) return im;
  const w = turn % 2 ? im.h : im.w, h = turn % 2 ? im.w : im.h, d = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [u, v] = unturn(turn, x, y, w - 1, h - 1); d[y * w + x] = im.d[v * im.w + u]; }
  return { w, h, d };
}
// Upright coordinates back to the original page; w and h are the upright size.
const unturn = (turn: number, x: number, y: number, w: number, h: number): Point => turn === 1 ? [y, w - x] : turn === 2 ? [w - x, h - y] : turn === 3 ? [h - y, x] : [x, y];

// --- math ---
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i; for (let r = i; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    if (Math.abs(A[i][i]) < 1e-12) return null;
    for (let r = i + 1; r < n; r++) { const f = A[r][i] / A[i][i]; for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; }
  }
  const x = Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c]; x[i] = s / A[i][i]; }
  return x;
}
const project = (H: number[], x: number, y: number): Point => { const z = H[6] * x + H[7] * y + 1; return [(H[0] * x + H[1] * y + H[2]) / z, (H[3] * x + H[4] * y + H[5]) / z]; };
type Pair = [number, number, number, number]; // key x,y -> student x,y
function homography(pairs: Pair[]): number[] | null {
  const A = Array.from({ length: 8 }, () => Array(8).fill(0)), b = Array(8).fill(0), S = 800; // scaled for numeric stability
  for (const p of pairs) {
    const [x, y, u, v] = p.map(n => n / S);
    for (const [row, t] of [[[x, y, 1, 0, 0, 0, -u * x, -u * y], u], [[0, 0, 0, x, y, 1, -v * x, -v * y], v]] as [number[], number][])
      for (let i = 0; i < 8; i++) { b[i] += row[i] * t; for (let j = 0; j < 8; j++) A[i][j] += row[i] * row[j]; }
  }
  const h = solve(A, b); return h && [h[0], h[1], h[2] * S, h[3], h[4], h[5] * S, h[6] / S, h[7] / S];
}
// Largest set of matches that one homography explains. Seeded, so results are repeatable.
function consensus(pairs: Pair[], tolerance: number): { H: number[]; count: number } | null {
  if (pairs.length < 8) return null;
  let seed = 1; const pick = () => { seed = seed * 16807 % 2147483647; return pairs[Math.floor(seed / 2147483647 * pairs.length)]; };
  let best: Pair[] = [];
  for (let k = 0; k < 400; k++) {
    const sample = new Set<Pair>(); while (sample.size < 4) sample.add(pick());
    const H = homography([...sample]); if (!H) continue;
    const fits = pairs.filter(p => { const [u, v] = project(H, p[0], p[1]); return Math.hypot(u - p[2], v - p[3]) < tolerance; });
    if (fits.length > best.length) best = fits;
  }
  const H = best.length >= 6 ? homography(best) : null;
  return H && { H, count: best.length };
}
const cubic = (x: number, y: number, w: number, h: number) => { x = x * 2 / w - 1; y = y * 2 / h - 1; return [1, x, y, x * x, x * y, y * y, x * x * x, x * x * y, x * y * y, y * y * y]; };
function mapping(H: number[], bend: PageFit['bend'], w: number, h: number): Mapping {
  if (!bend) return (x, y) => project(H, x, y);
  return (x, y) => { let [u, v] = project(H, x, y); const b = cubic(x, y, w, h); for (let i = 0; i < 10; i++) { u += b[i] * bend[0][i]; v += b[i] * bend[1][i]; } return [u, v]; };
}

// --- key preparation (reused for every student) ---
interface Patch { x: number; y: number; mean: number; sd: number; samples: [number, number, number][] }
export interface PreparedKey { w: number; h: number; ink: Gray; patches: Patch[]; coarse: [number, number, number][] }
export function prepareKey(page: Gray): PreparedKey {
  const ink = strokes(page), soft = blur(ink, 6), { w, h } = page;
  const coarse: [number, number, number][] = [];
  for (let y = 20; y < h - 20; y += 18) for (let x = 20; x < w - 20; x += 18) coarse.push([x, y, at(soft, x, y)]);
  const mean = coarse.reduce((s, p) => s + p[2], 0) / coarse.length; for (const p of coarse) p[2] -= mean;
  const patches: Patch[] = [];
  for (let y = HALF + 4; y < h - HALF; y += 26) for (let x = HALF + 4; x < w - HALF; x += 26) {
    const samples: Patch['samples'] = []; let s1 = 0, s2 = 0, gx = 0, gy = 0;
    for (let dy = -HALF; dy <= HALF; dy += 3) for (let dx = -HALF; dx <= HALF; dx += 3) {
      const v = at(ink, x + dx, y + dy); samples.push([dx, dy, v]); s1 += v; s2 += v * v;
      gx += (at(ink, x + dx + 1, y + dy) - v) ** 2; gy += (at(ink, x + dx, y + dy + 1) - v) ** 2;
    }
    const n = samples.length, avg = s1 / n, sd = Math.sqrt(s2 / n - avg * avg);
    // Needs detail in both directions: a bare line matches anywhere along itself.
    if (sd >= 4 && Math.min(gx, gy) >= 0.12 * Math.max(gx, gy)) patches.push({ x, y, mean: avg, sd, samples });
  }
  return { w, h, ink, patches, coarse };
}

// --- matching ---
// Best position for each patch within `reach` pixels of where the mapping expects it.
function findPatches(key: PreparedKey, ink: Gray, map: Mapping, reach: number, step: number, minScore: number) {
  const out: { x: number; y: number; u: number; v: number; off: number }[] = [];
  for (const p of key.patches) {
    const n = p.samples.length; const W = p.samples.map(([dx, dy, v]) => { const [a, b] = map(p.x + dx, p.y + dy); return [a, b, v - p.mean]; });
    const score = (dx: number, dy: number) => {
      let a = 0, s1 = 0, s2 = 0; for (const [u, v, k] of W) { const q = at(ink, u + dx, v + dy); a += q * k; s1 += q; s2 += q * q; }
      return a / (p.sd * n * Math.sqrt(Math.max(1e-6, s2 / n - (s1 / n) ** 2)));
    };
    let best = [-1, 0, 0]; const consider = (dx: number, dy: number) => { const s = score(dx, dy); if (s > best[0]) best = [s, dx, dy]; };
    for (let dy = -reach; dy <= reach; dy += step) for (let dx = -reach; dx <= reach; dx += step) consider(dx, dy);
    if (step > 1) { const [, cx, cy] = best; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) consider(cx + dx, cy + dy); }
    if (best[0] > minScore) { const [u, v] = map(p.x, p.y); out.push({ x: p.x, y: p.y, u: u + best[1], v: v + best[2], off: Math.hypot(best[1], best[2]) }); }
  }
  return out;
}
// Rough position, size and tilt, by sliding a blurred key over the blurred page.
function roughFit(key: PreparedKey, ink: Gray, scales: number[]): number[] {
  const soft = blur(ink, 6), fit = Math.min(ink.w / key.w, ink.h / key.h), cx = key.w / 2, cy = key.h / 2;
  const some = key.coarse.filter((_, i) => i % 5 === 0); // enough to shortlist, five times faster
  const score = (points: PreparedKey['coarse'], r: number, z: number, tx: number, ty: number) => {
    const c = Math.cos(r) * z * fit, s = Math.sin(r) * z * fit, n = points.length; let a = 0, s1 = 0, s2 = 0;
    for (const [x, y, k] of points) { const q = at(soft, ink.w / 2 + tx + (x - cx) * c - (y - cy) * s, ink.h / 2 + ty + (x - cx) * s + (y - cy) * c); a += q * k; s1 += q; s2 += q * q; }
    return a / Math.sqrt(s2 - s1 * s1 / n + 1e-6);
  };
  let best = [-1, 0, 1, 0, 0]; const consider = (r: number, z: number, x: number, y: number) => { const v = score(key.coarse, r, z, x, y); if (v > best[0]) best = [v, r, z, x, y]; };
  let shortlist: number[][] = [];
  for (let r = -8; r <= 8; r += 2) for (const z of scales) for (let x = -90; x <= 90; x += 15) for (let y = -90; y <= 90; y += 15) {
    const v = score(some, r * Math.PI / 180, z, x, y); if (shortlist.length < 40 || v > shortlist[39][0]) { shortlist.push([v, r * Math.PI / 180, z, x, y]); shortlist = shortlist.sort((a, b) => b[0] - a[0]).slice(0, 40); }
  }
  for (const [, r, z, x, y] of shortlist) consider(r, z, x, y);
  for (const f of [0.5, 0.5, 0.25, 0.25]) { const [, r, z, x, y] = best; for (let a = -2; a <= 2; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) for (let d = -1; d <= 1; d++) consider(r + a * f * 0.02, z + b * f * 0.04, x + c * f * 14, y + d * f * 14); }
  const [, r, z, tx, ty] = best, c = Math.cos(r) * z * fit, s = Math.sin(r) * z * fit;
  return [c, -s, ink.w / 2 + tx - cx * c + cy * s, s, c, ink.h / 2 + ty - cx * s - cy * c, 0, 0];
}
function flatFit(key: PreparedKey, ink: Gray, scales: number[], stages: [number, number, number][]): { H: number[]; count: number; share: number } | null {
  let H = roughFit(key, ink, scales), result: { H: number[]; count: number; share: number } | null = null;
  for (const [reach, step, tolerance] of stages) {
    const m = findPatches(key, ink, (x, y) => project(H, x, y), reach, step, 0.55); if (m.length < 8) return null;
    const c = consensus(m.map(q => [q.x, q.y, q.u, q.v]), tolerance); if (!c) return null;
    H = c.H; result = { ...c, share: c.count / m.length };
  }
  return result;
}
function bendFit(key: PreparedKey, ink: Gray, H: number[]): [number[], number[]] | null {
  let bend: [number[], number[]] | null = null;
  for (const [reach, step, cut] of [[24, 3, 12], [14, 2, 6], [7, 1, 3]]) {
    const m = findPatches(key, ink, mapping(H, bend, key.w, key.h), reach, step, 0.62); if (m.length < 20) return null;
    for (let round = 0; round < 8; round++) { // reweighted least squares: matches that disagree lose their say
      const map = mapping(H, bend, key.w, key.h), A = Array.from({ length: 10 }, () => Array(10).fill(0)), X = Array(10).fill(0), Y = Array(10).fill(0);
      for (const q of m) {
        const [gu, gv] = map(q.x, q.y), r = Math.hypot(gu - q.u, gv - q.v) / (cut * (round < 4 ? 2 : 1)); if (r >= 1) continue;
        const w = (1 - r * r) ** 2, b = cubic(q.x, q.y, key.w, key.h), [hu, hv] = project(H, q.x, q.y);
        for (let i = 0; i < 10; i++) { X[i] += w * b[i] * (q.u - hu); Y[i] += w * b[i] * (q.v - hv); for (let j = 0; j < 10; j++) A[i][j] += w * b[i] * b[j]; }
      }
      for (let i = 0; i < 10; i++) A[i][i] += i < 3 ? 0.05 : 0.5; // prefer no bend without evidence
      const a = solve(A.map(r => [...r]), X), b = solve(A, Y); if (!a || !b) return null; bend = [a, b];
    }
  }
  return bend;
}

const NORMAL = [0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1, 1.05, 1.1], WIDE = [0.5, 0.55, 0.6, 0.65, ...NORMAL, 1.15, 1.2];
const agreeing = (m: { off: number }[]) => m.filter(q => q.off <= AGREE).length;

// Null means nothing on the page resembles the key. A result still needs locate() to say whether each question can be trusted.
export function fitPage(key: PreparedKey, page: Gray): PageFit | null {
  if (key.patches.length < 20) return null; // too little printed on the key page to ever be sure
  let best: { H: number[]; count: number; share: number; turn: number; ink: Gray } | null = null;
  const turns = (page.w > page.h) === (key.w > key.h) ? [0, 2, 1, 3] : [1, 3, 0, 2]; const upright = turns.map(t => strokes(rotate(page, t)));
  search: for (const wide of [false, true]) { // the wide search is slow, so only when the normal one fails
    for (const [i, turn] of turns.entries()) {
      const r = flatFit(key, upright[i], wide ? WIDE : NORMAL, wide ? [[40, 3, 16], [24, 3, 9], [12, 2, 4], [5, 1, 2.5]] : [[26, 3, 9], [12, 2, 4], [5, 1, 2.5]]);
      if (r && (!best || r.count > best.count)) best = { ...r, turn, ink: upright[i] };
      if (r && r.count >= 40 && r.share >= 0.55) break search;
    }
    if (best && best.count >= 40 && best.share >= 0.5) break;
  }
  if (!best) return null;
  const { ink, turn } = best; let H = best.H;
  const check = (bend: PageFit['bend'], reach = 14) => findPatches(key, ink, mapping(H, bend, key.w, key.h), reach, 2, 0.62);
  // The first flat fit can settle on part of the page. The bent fit reaches the rest, so refit flat from its matches.
  const first = bendFit(key, ink, H);
  if (first) { const c = consensus(check(first, 10).map(q => [q.x, q.y, q.u, q.v]), AGREE); if (c && c.count > agreeing(check(null))) H = c.H; }
  const bend = bendFit(key, ink, H); let m = check(null), useBend = false;
  if (bend) { const n = check(bend); if (agreeing(n) > 1.05 * agreeing(m)) { m = n; useBend = true; } }
  return { turn, size: [key.w, key.h, ink.w, ink.h], flat: H, bend, useBend, matches: m.map(q => [q.x, q.y, Math.round(q.off * 10) / 10]) };
}

// Key page position (0-1) to the original student page (0-1).
export function placer(fit: PageFit): Mapping {
  const [kw, kh, sw, sh] = fit.size, map = mapping(fit.flat, fit.useBend ? fit.bend : null, kw, kh);
  return (x, y) => { const [u, v] = map(x * kw, y * kh); return unturn(fit.turn, u / sw, v / sh, 1, 1); };
}

// The reverse of placer(): original student page position to key page position. Solved step by step because a bend has no direct inverse.
export function unplacer(fit: PageFit): Mapping {
  const place = placer(fit), e = 1e-3;
  return (u, v) => {
    let x = 0.5, y = 0.5;
    for (let i = 0; i < 12; i++) {
      const [a, b] = place(x, y), [ax, bx] = place(x + e, y), [ay, by] = place(x, y + e); const du = u - a, dv = v - b;
      const j = [(ax - a) / e, (ay - a) / e, (bx - b) / e, (by - b) / e], det = j[0] * j[3] - j[1] * j[2]; if (Math.abs(det) < 1e-9) break;
      x = Math.max(-1, Math.min(2, x + (du * j[3] - dv * j[1]) / det)); y = Math.max(-1, Math.min(2, y + (dv * j[0] - du * j[2]) / det));
      if (Math.hypot(du, dv) < 1e-7) break;
    }
    return [x, y];
  };
}

// Whether the fit can be trusted for one question, and how much extra to show around it (0-1 of the page).
export function locate(fit: PageFit, r: Region): { sure: boolean; margin: number } {
  const [kw, kh] = fit.size, x0 = r.x * kw, x1 = x0 + r.width * kw, y0 = r.y * kh, y1 = y0 + r.height * kh;
  const all = fit.matches.map(([x, y, off]) => ({ x, y, off })), total = agreeing(all), share = all.length ? total / all.length : 0;
  const near = all.filter(q => q.x > x0 - 60 && q.x < x1 + 60 && q.y > y0 - 60 && q.y < y1 + 60), ok = near.filter(q => q.off <= AGREE);
  let gap = 0; // how far the flat and bent fits, made independently, disagree about this question
  if (fit.bend) { const a = mapping(fit.flat, null, kw, kh), b = mapping(fit.flat, fit.bend, kw, kh); for (const x of [x0, x1]) for (const y of [y0, y1]) { const [p, q] = a(x, y), [s, t] = b(x, y); gap = Math.max(gap, Math.hypot(p - s, q - t)); } }
  const surrounds = (edge: number) => { const dx = edge * (x1 - x0), dy = edge * (y1 - y0); return ok.some(q => q.x < x0 + dx) && ok.some(q => q.x > x1 - dx) && ok.some(q => q.y < y0 + dy) && ok.some(q => q.y > y1 - dy); };
  const nearShare = near.length ? ok.length / near.length : 0;
  // Two ways to be sure:
  // the paper is flat: the page as a whole agrees and letting it bend changes nothing, so a few nearby lookalikes can't mislead;
  // or matches surround the question itself and mostly agree.
  const isFlat = !fit.useBend && !!fit.bend && total >= 60 && share >= 0.7 && gap < (total >= 120 && share >= 0.75 ? 0.005 : 0.0015) * kw && ok.length >= 3 && nearShare >= 0.4;
  const isSurrounded = surrounds(0.25), sure = isFlat || (share >= 0.5 && nearShare >= 0.7 && ok.length >= 8 && isSurrounded);
  const error = ok.length ? Math.sqrt(ok.reduce((s, q) => s + q.off ** 2, 0) / ok.length) : AGREE;
  return { sure, margin: 0.012 + (isSurrounded ? 0 : 0.015) + (2 * error + (fit.useBend ? 0.5 * gap : gap)) / kw };
}

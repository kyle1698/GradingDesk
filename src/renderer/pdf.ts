// pdf.js rendering and straightening. Regions are normalized 0-1.
import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Region } from '../core/types';
import { ALIGN_SIZE, placer, unplacer, type Gray, type PageFit } from '../core/align';
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
const PAGE_SIZE = 2000; // long side in pixels, about 180 DPI for a letter page
const worker = new pdfjs.PDFWorker(); // shared: by default pdf.js starts a new worker for every document

export async function loadPdf(data: Uint8Array): Promise<PDFDocumentProxy> {
  try { return await pdfjs.getDocument({ data, worker }).promise; }
  catch (e: any) { throw new Error(e?.name === 'PasswordException' ? 'PDF is password-protected.' : `Corrupted or unreadable PDF: ${e?.message ?? e}`); }
}
// Sized by pixels, not DPI: PDFs made from phone photos can claim to be several feet wide.
async function renderPage(doc: PDFDocumentProxy, pageNum: number, longSide = PAGE_SIZE): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(pageNum); const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: longSide / Math.max(base.width, base.height) });
  const canvas = document.createElement('canvas'); canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
  await page.render({ canvasContext: canvas.getContext('2d', { willReadFrequently: true })!, viewport }).promise;
  return canvas;
}
export async function grayPage(doc: PDFDocumentProxy, pageNum: number): Promise<Gray> {
  const c = await renderPage(doc, pageNum, ALIGN_SIZE), { width: w, height: h } = c, px = c.getContext('2d')!.getImageData(0, 0, w, h).data;
  const d = new Float32Array(w * h); for (let i = 0; i < d.length; i++) d[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  return { w, h, d };
}

// Redraws a student page so it lines up with the key, with a little extra around the edges.
const EDGE = 0.03;
export const onStraight = (r: Region): Region => ({ x: (r.x + EDGE) / (1 + 2 * EDGE), y: (r.y + EDGE) / (1 + 2 * EDGE), width: r.width / (1 + 2 * EDGE), height: r.height / (1 + 2 * EDGE) });
// Positions on a straightened page to and from the student's original page.
export function straightMaps(fit: PageFit) {
  const place = placer(fit), unplace = unplacer(fit), all = 1 + 2 * EDGE;
  return { toPage: (x: number, y: number) => place(x * all - EDGE, y * all - EDGE), fromPage: (x: number, y: number): [number, number] => { const [a, b] = unplace(x, y); return [(a + EDGE) / all, (b + EDGE) / all]; } };
}
function straighten(source: HTMLCanvasElement, fit: PageFit): HTMLCanvasElement {
  const [kw, kh] = fit.size, scale = PAGE_SIZE / Math.max(kw, kh), W = Math.round(kw * scale), H = Math.round(kh * scale), sw = source.width, sh = source.height;
  const from = source.getContext('2d')!.getImageData(0, 0, sw, sh).data, out = document.createElement('canvas'); out.width = W; out.height = H;
  const ctx = out.getContext('2d')!, image = ctx.createImageData(W, H), to = image.data, place = placer(fit);
  const STEP = 16, cols = Math.ceil(W / STEP) + 1, rows = Math.ceil(H / STEP) + 1, grid = new Float32Array(cols * rows * 2); // exact on a coarse grid, interpolated between
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const [u, v] = place(c * STEP / W * (1 + 2 * EDGE) - EDGE, r * STEP / H * (1 + 2 * EDGE) - EDGE); grid[(r * cols + c) * 2] = u * sw - 0.5; grid[(r * cols + c) * 2 + 1] = v * sh - 0.5; }
  for (let y = 0; y < H; y++) {
    const r = Math.floor(y / STEP), g = y / STEP - r;
    for (let x = 0; x < W; x++) {
      const c = Math.floor(x / STEP), f = x / STEP - c, i = (r * cols + c) * 2, j = i + cols * 2, o = (y * W + x) * 4; to[o + 3] = 255;
      const u = (grid[i] * (1 - f) + grid[i + 2] * f) * (1 - g) + (grid[j] * (1 - f) + grid[j + 2] * f) * g, v = (grid[i + 1] * (1 - f) + grid[i + 3] * f) * (1 - g) + (grid[j + 1] * (1 - f) + grid[j + 3] * f) * g;
      const a = Math.floor(u), b = Math.floor(v); if (a < 0 || b < 0 || a >= sw - 1 || b >= sh - 1) { to[o] = to[o + 1] = to[o + 2] = 128; continue; } // off the photo
      const p = u - a, q = v - b, k = (b * sw + a) * 4, l = k + sw * 4;
      for (let n = 0; n < 3; n++) to[o + n] = (from[k + n] * (1 - p) + from[k + 4 + n] * p) * (1 - q) + (from[l + n] * (1 - p) + from[l + 4 + n] * p) * q;
    }
  }
  ctx.putImageData(image, 0, 0); return out;
}

// Holds the open PDFs and their rendered pages (about 12 MB each), so drop() what is no longer on screen.
export class PdfCache {
  private docs = new Map<string, Promise<PDFDocumentProxy>>();
  private pages = new Map<string, Promise<HTMLCanvasElement>>();
  constructor(private read: (path: string[]) => Promise<Uint8Array>) {}
  private keep<T>(map: Map<string, Promise<T>>, key: string, make: () => Promise<T>): Promise<T> {
    let p = map.get(key);
    if (!p) { p = make(); map.set(key, p); p.catch(() => map.delete(key)); } // callers still get the error; just don't cache it
    return p;
  }
  doc(path: string[]) { return this.keep(this.docs, path.join('/'), async () => loadPdf(await this.read(path))); }
  page(path: string[], n: number) { return this.keep(this.pages, `${path.join('/')}#${n}`, async () => renderPage(await this.doc(path), n)); }
  straight(path: string[], n: number, fit: PageFit) { return this.keep(this.pages, `${path.join('/')}#${n} straight`, async () => straighten(await this.page(path, n), fit)); }
  async image(path: string[], n: number) { return (await this.page(path, n)).toDataURL('image/jpeg', 0.9); }
  async allPages(path: string[]) { const { numPages } = await this.doc(path); return Promise.all(Array.from({ length: numPages }, (_, i) => this.page(path, i + 1))); }
  drop(except: string[][] = []) {
    const keep = new Set(except.map(p => p.join('/')));
    for (const [k, doc] of this.docs) if (!keep.has(k)) { this.docs.delete(k); doc.then(d => d.destroy(), () => {}); } // failed loads have nothing to free
    for (const k of this.pages.keys()) if (!keep.has(k.slice(0, k.lastIndexOf('#')))) this.pages.delete(k);
  }
}

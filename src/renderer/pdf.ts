// pdf.js rendering + canvas cropping. Fixed DPI (144). Regions are normalized 0-1.
import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Region } from '../core/types';
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
const SCALE = 144 / 72;
const worker = new pdfjs.PDFWorker(); // shared: by default pdf.js starts a new worker for every document

export async function loadPdf(data: Uint8Array): Promise<PDFDocumentProxy> {
  try { return await pdfjs.getDocument({ data, worker }).promise; }
  catch (e: any) { throw new Error(e?.name === 'PasswordException' ? 'PDF is password-protected.' : `Corrupted or unreadable PDF: ${e?.message ?? e}`); }
}
async function renderPage(doc: PDFDocumentProxy, pageNum: number): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(pageNum);
  const viewport = page.getViewport({ scale: SCALE });
  const canvas = document.createElement('canvas'); canvas.width = viewport.width; canvas.height = viewport.height;
  await page.render({ canvasContext: canvas.getContext('2d')!, viewport }).promise;
  return canvas;
}
function cropRegion(source: HTMLCanvasElement, region: Region): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(source.width * region.width));
  canvas.height = Math.max(1, Math.round(source.height * region.height));
  canvas.getContext('2d')!.drawImage(source, source.width * region.x, source.height * region.y, source.width * region.width, source.height * region.height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// Holds the open PDFs and their rendered pages (about 8 MB each), so drop() what is no longer on screen.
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
  private page(path: string[], n: number) { return this.keep(this.pages, `${path.join('/')}#${n}`, async () => renderPage(await this.doc(path), n)); }
  async image(path: string[], n: number, region?: Region) { const page = await this.page(path, n); return (region ? cropRegion(page, region) : page).toDataURL('image/png'); }
  async allPages(path: string[]) { const { numPages } = await this.doc(path); return Promise.all(Array.from({ length: numPages }, (_, i) => this.image(path, i + 1))); }
  drop(except: string[][] = []) {
    const keep = new Set(except.map(p => p.join('/')));
    for (const [k, doc] of this.docs) if (!keep.has(k)) { this.docs.delete(k); doc.then(d => d.destroy(), () => {}); } // failed loads have nothing to free
    for (const k of this.pages.keys()) if (!keep.has(k.slice(0, k.lastIndexOf('#')))) this.pages.delete(k);
  }
}

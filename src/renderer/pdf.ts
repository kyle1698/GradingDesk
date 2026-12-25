// pdf.js rendering + canvas cropping. Fixed DPI (144). Regions are normalized 0-1.
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
export const DPI = 144;
export async function loadPdf(data: ArrayBuffer) {
  try { return await pdfjs.getDocument({ data }).promise; }
  catch (e: any) { throw new Error(e?.name === 'PasswordException' ? 'PDF is password-protected.' : `Corrupted or unreadable PDF: ${e?.message ?? e}`); }
}
export async function renderPage(doc: any, pageNum: number, scale = DPI / 72): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(pageNum);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas'); canvas.width = viewport.width; canvas.height = viewport.height;
  await page.render({ canvasContext: canvas.getContext('2d')!, viewport }).promise;
  return canvas;
}
export function cropRegion(source: HTMLCanvasElement, region: { x: number; y: number; width: number; height: number }): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(source.width * region.width));
  canvas.height = Math.max(1, Math.round(source.height * region.height));
  canvas.getContext('2d')!.drawImage(source, source.width * region.x, source.height * region.y, source.width * region.width, source.height * region.height, 0, 0, canvas.width, canvas.height);
  return canvas;
}
export function canvasToDataUrl(canvas: HTMLCanvasElement): string { return canvas.toDataURL('image/png'); }

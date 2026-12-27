// Builds the PDF handed back to a student: their original pages with pen marks, each question's
// score at its box, and the total on page 1. The original content is kept as is, not re-rendered.
import { PDFDocument, StandardFonts, rgb, degrees, pushGraphicsState, popGraphicsState, moveTo, lineTo, stroke, setLineWidth, setLineCap, setLineJoin, setStrokingColor, LineCapStyle, LineJoinStyle, type PDFPage, type PDFFont } from 'pdf-lib';
import { locate, placer, type PageFit } from '../core/align';
import { PEN_WIDTH, type Stroke } from '../core/marks';
import { isDrawn } from '../core/regions';
import type { KeyDoc, Question } from '../core/types';

export interface MarkedInput { questions: Question[]; key: KeyDoc; points: Record<string, string>; fits: (PageFit | null)[]; strokes: Stroke[] }
const RED = rgb(0.85, 0.08, 0.08);
type Point = [number, number];

// Displayed position (0-1 from the top left, after the page's own rotation) to PDF coordinates.
function displayMap(page: PDFPage): { at: (x: number, y: number) => Point; width: number } {
  const { x, y, width: w, height: h } = page.getCropBox(), turn = ((page.getRotation().angle % 360) + 360) % 360;
  const at = (u: number, v: number): Point => turn === 90 ? [x + v * w, y + u * h] : turn === 180 ? [x + (1 - u) * w, y + v * h] : turn === 270 ? [x + (1 - v) * w, y + (1 - u) * h] : [x + u * w, y + (1 - v) * h];
  return { at, width: turn % 180 ? h : w };
}
// Writes text whose top right corner is at `corner`, level with the line towards `corner` from `left`.
function label(page: PDFPage, font: PDFFont, text: string, size: number, left: Point, corner: Point) {
  const angle = Math.atan2(corner[1] - left[1], corner[0] - left[0]), dir: Point = [Math.cos(angle), Math.sin(angle)], up: Point = [-dir[1], dir[0]];
  const w = font.widthOfTextAtSize(text, size), pad = size * 0.25;
  const from = (right: number, down: number): Point => [corner[0] - dir[0] * right - up[0] * down, corner[1] - dir[1] * right - up[1] * down];
  const [bx, by] = from(w + 2 * pad, size + pad), [tx, ty] = from(w + pad, size * 0.95); const rotate = degrees(angle * 180 / Math.PI);
  page.drawRectangle({ x: bx, y: by, width: w + 2 * pad, height: size + pad, rotate, color: rgb(1, 1, 1), opacity: 0.8 });
  page.drawText(text, { x: tx, y: ty, size, font, color: RED, rotate });
}
const round = (n: number) => String(Math.round(n * 100) / 100);

export async function buildMarkedPdf(original: Uint8Array, { questions, key, points, fits, strokes }: MarkedInput): Promise<Uint8Array> {
  const doc = await PDFDocument.load(original, { updateMetadata: false }), font = await doc.embedFont(StandardFonts.HelveticaBold);
  const pages = doc.getPages(), unplaced = new Map<number, string[]>();
  for (const s of strokes) {
    const page = pages[s.page - 1]; if (!page) throw new Error(`Marks are on page ${s.page}, but the PDF has ${pages.length}.`);
    const { at, width } = displayMap(page), pts = s.points.map(([x, y]) => at(x, y)); if (pts.length === 1) pts.push([pts[0][0] + 0.01, pts[0][1]]); // a dot
    page.pushOperators(pushGraphicsState(), setStrokingColor(RED), setLineWidth(PEN_WIDTH * width), setLineCap(LineCapStyle.Round), setLineJoin(LineJoinStyle.Round), moveTo(...pts[0]), ...pts.slice(1).map(p => lineTo(...p)), stroke(), popGraphicsState());
  }
  for (const q of questions) {
    if (!isDrawn(q)) throw new Error(`${q.id} has no box on the key.`);
    const text = `${points[q.id]}/${key.maxPoints[q.id]}`, fit = fits[q.page - 1], page = pages[q.page - 1];
    if (!page || !fit || !locate(fit, q.region).sure) { const n = Math.min(q.page, pages.length) - 1; unplaced.set(n, [...(unplaced.get(n) ?? []), `${q.id}: ${text}`]); continue; }
    const place = placer(fit), { at, width } = displayMap(page), { x, y, width: w } = q.region;
    label(page, font, text, width * 0.024, at(...place(x + w * 0.5, y + 0.006)), at(...place(x + w - 0.006, y + 0.006)));
  }
  // Scores whose box couldn't be located go in a list at the bottom of the page instead of a guessed spot.
  for (const [n, scores] of unplaced) {
    const { at, width } = displayMap(pages[n]), size = width * 0.02; const perLine = 7, lines = Array.from({ length: Math.ceil(scores.length / perLine) }, (_, i) => scores.slice(i * perLine, (i + 1) * perLine).join('   '));
    lines.forEach((line, i) => { const v = 0.98 - (lines.length - i) * 0.025; label(pages[n], font, line, size, at(0.5, v), at(0.98, v)); });
  }
  const total = questions.reduce((s, q) => s + Number(points[q.id]), 0), max = questions.reduce((s, q) => s + key.maxPoints[q.id], 0);
  const { at, width } = displayMap(pages[0]);
  label(pages[0], font, `Total: ${round(total)}/${round(max)}${max > 0 ? ` (${round(total / max * 100)}%)` : ''}`, width * 0.032, at(0.5, 0.012), at(0.985, 0.012));
  return doc.save();
}

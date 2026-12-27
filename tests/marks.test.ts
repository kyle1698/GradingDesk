import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { validateMarks, distanceTo } from '../src/core/marks';
import { placer, unplacer, type PageFit } from '../src/core/align';
import { buildMarkedPdf } from '../src/main/markedPdf';

const fit: PageFit = { turn: 1, size: [800, 1035, 780, 1040], flat: [0.85, -0.09, 80, 0.1, 0.83, 60, 0.00004, 0.00002], bend: [[1, 2, -3, 4, 1, -2, 3, 1, 0, 2], [0, 5, 1, -8, 2, 3, 1, -2, 4, 0]], useBend: true, matches: [] };
describe('marks', () => {
  it('unplacer reverses placer, even on a turned, bent page', () => {
    const place = placer(fit), back = unplacer(fit);
    for (const x of [-0.03, 0.2, 0.5, 0.97]) for (const y of [0.01, 0.4, 1.02]) { const [a, b] = back(...place(x, y)); expect(a).toBeCloseTo(x, 4); expect(b).toBeCloseTo(y, 4); }
  });
  it('measures distance to a stroke, for the eraser', () => {
    const s = { page: 1, points: [[0.1, 0.1], [0.5, 0.1]] as [number, number][] };
    expect(distanceTo(s, [0.3, 0.2], 1.5)).toBeCloseTo(0.15); expect(distanceTo(s, [0.6, 0.1], 1.5)).toBeCloseTo(0.1); expect(distanceTo({ page: 1, points: [[0.2, 0.2]] }, [0.2, 0.2], 1)).toBe(0);
  });
  it('rejects malformed marks', () => {
    expect(validateMarks({ strokes: [{ page: 2, points: [[0, 1]] }] })).toHaveLength(1);
    for (const bad of [null, {}, { strokes: [{ page: 0, points: [[0, 1]] }] }, { strokes: [{ page: 1, points: [] }] }, { strokes: [{ page: 1, points: [[0, null]] }] }]) expect(() => validateMarks(bad)).toThrow(/Invalid marks/);
  });
});
describe('marked pdf', () => {
  const questions = [{ id: 'q1', page: 1, region: { x: 0.1, y: 0.1, width: 0.5, height: 0.2 } }], base = { questions, key: { maxPoints: { q1: 5 } }, points: { q1: '3.5' }, fits: [null], strokes: [] };
  const blank = async () => { const d = await PDFDocument.create(); d.addPage([612, 792]); d.addPage([612, 792]); return d.save(); };
  it('keeps every page and adds to the file', async () => {
    const original = await blank(), out = await buildMarkedPdf(original, { ...base, strokes: [{ page: 2, points: [[0.1, 0.1], [0.2, 0.2]] }] });
    expect((await PDFDocument.load(out)).getPageCount()).toBe(2); expect(out.length).toBeGreaterThan(original.length);
  });
  it('fails clearly when marks point at a missing page', async () => { await expect(buildMarkedPdf(await blank(), { ...base, strokes: [{ page: 3, points: [[0, 0]] }] })).rejects.toThrow(/page 3/); });
});

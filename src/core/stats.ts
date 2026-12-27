// Summary numbers and histogram for a set of percentages. The students are the whole class, not a sample of one, so the
// standard deviation divides by n (Excel's STDEV.P).
export interface Summary { n: number; mean: number; median: number; min: number; max: number; sd: number }
export interface Bin { from: number; to: number; count: number }

export function summarize(values: number[]): Summary | null {
  const n = values.length; if (!n) return null;
  const sorted = [...values].sort((a, b) => a - b), mean = sorted.reduce((a, b) => a + b, 0) / n;
  return { n, mean, median: (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2, min: sorted[0], max: sorted[n - 1], sd: Math.sqrt(sorted.reduce((s, v) => s + (v - mean) ** 2, 0) / n) };
}
// Percentage points per bar: narrower when scores bunch together, as final grades do.
export const binSize = (values: number[]): number => (summarize(values)?.sd ?? 0) < 8 ? 5 : 10;
// Where the axis ends: 100, or higher when extra credit goes past it.
export const axisTop = (values: number[]): number => Math.max(100, ...values.map(v => Math.ceil(v / 10) * 10));
// 90 belongs to 90-100, and so does 100 itself.
export const binOf = (value: number, size: number): number => value === 100 ? 100 / size - 1 : Math.floor(value / size);
export function histogram(values: number[], top: number, size: number): Bin[] {
  const bins = Array.from({ length: top / size }, (_, i) => ({ from: i * size, to: (i + 1) * size, count: 0 }));
  for (const v of values) bins[Math.min(binOf(v, size), bins.length - 1)].count++;
  return bins;
}
// Height of a normal curve at x, in students per bar, for the same class size, mean and spread.
export const normalCount = (s: Summary, x: number, size: number): number => s.n * size / (s.sd * Math.sqrt(2 * Math.PI)) * Math.exp(-((x - s.mean) ** 2) / (2 * s.sd ** 2));

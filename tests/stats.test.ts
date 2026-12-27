import { describe, it, expect } from 'vitest';
import { axisTop, histogram, binSize, normalCount, summarize } from '../src/core/stats';

describe('distribution', () => {
  it('summary numbers', () => {
    expect(summarize([])).toBeNull(); expect(summarize([70])).toEqual({ n: 1, mean: 70, median: 70, min: 70, max: 70, sd: 0 });
    expect(summarize([90, 20, 40, 50])).toMatchObject({ n: 4, mean: 50, median: 45, min: 20, max: 90 }); expect(summarize([2, 4, 4, 4, 5, 5, 7, 9])!.sd).toBe(2); // a textbook example
  });
  it('bars: 90 and 100 are in the top one, 89.9 is not', () => {
    const counts = (v: number[]) => histogram(v, axisTop(v), 10).map(b => b.count); expect(counts([0, 9.99, 10, 89.9, 90, 100])).toEqual([2, 1, 0, 0, 0, 0, 0, 0, 1, 2]);
  });
  it('uses narrower bars when scores bunch together', () => {
    expect(binSize([60, 65, 70])).toBe(5); expect(binSize([20, 60, 95])).toBe(10); expect(histogram([60, 64.9, 65, 100], 100, 5).filter(b => b.count).map(b => [b.from, b.count])).toEqual([[60, 2], [65, 1], [95, 1]]);
  });
  it('extra credit gets its own bars, and every value lands in one', () => {
    const v = [100, 104, 110, 55]; expect(axisTop(v)).toBe(110); expect(axisTop([111])).toBe(120); const bins = histogram(v, axisTop(v), 10); expect(bins).toHaveLength(11); expect(bins.reduce((s, b) => s + b.count, 0)).toBe(4); expect(bins[10].count).toBe(2);
  });
  it('the normal curve covers about as many students as there are', () => {
    const s = summarize([40, 50, 55, 60, 60, 65, 70, 80])!; let area = 0; for (let x = -100; x < 250; x += 1) area += normalCount(s, x, 10) / 10; expect(area).toBeCloseTo(8, 1);
  });
});

// Points: dot separator only, decimals allowed, above max allowed, negatives rejected. Empty = ungraded.
export function parsePoints(raw: string): number | null {
  const text = raw.trim();
  return /^(\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : null; // 7, 7.5, .5
}

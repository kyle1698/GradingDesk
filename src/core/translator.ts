// Generic CSV translator (v1): inputs = roster CSV -> manifest; outputs = gradebook CSV -> LMS-style CSV.
// LMS-specific translators plug in here without touching the core.
import { parseManifest, manifestToCsv } from './manifest';
import { parseCsv, toCsv } from './csv';
export const rosterToManifest = (csv: string) => parseManifest(csv);
export const manifestToRoster = (csv: string) => manifestToCsv(parseManifest(csv).entries);
export function gradebookToLms(csv: string): string {
  const rows = parseCsv(csv); if (!rows.length) return toCsv([['student_id', 'total', 'max', 'percent', 'status']]);
  const h = rows[0].map(x => x.trim()); const idx = (n: string) => h.indexOf(n);
  return toCsv([['student_id', 'total', 'max', 'percent', 'status'], ...rows.slice(1).map(r => [r[idx('student_id')] ?? '', r[idx('total')] ?? '', r[idx('max')] ?? '', r[idx('percent')] ?? '', r[idx('status')] ?? ''])]);
}

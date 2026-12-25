import { parseCsv, toCsv } from './csv';
import type { ManifestEntry, Issue } from './types';
export function parseManifest(text: string): { entries: ManifestEntry[]; issues: Issue[] } {
  const rows = parseCsv(text); const issues: Issue[] = [];
  if (!rows.length) return { entries: [], issues: [{ kind: 'missing-headers', message: 'Manifest is empty.' }] };
  const header = rows[0].map(h => h.trim().toLowerCase());
  if (!header.includes('student_id') || !header.includes('name')) {
    return { entries: [], issues: [{ kind: 'missing-headers', message: 'Manifest requires student_id and name headers.' }] };
  }
  const si = header.indexOf('student_id'), ni = header.indexOf('name');
  const entries: ManifestEntry[] = []; const seen = new Set<string>();
  for (const r of rows.slice(1)) {
    const id = (r[si] ?? '').trim(), name = (r[ni] ?? '').trim();
    if (!id) { issues.push({ kind: 'blank-id', message: 'Row with blank student_id skipped.' }); continue; }
    if (seen.has(id)) issues.push({ kind: 'duplicate-id', message: `Duplicate student_id: ${id}`, student_id: id });
    seen.add(id);
    if (!name) issues.push({ kind: 'blank-name', message: `Blank name for student_id ${id}`, student_id: id });
    entries.push({ student_id: id, name }); // string only: leading zeros preserved
  }
  return { entries, issues };
}
export function manifestToCsv(entries: ManifestEntry[]): string {
  return toCsv([['student_id', 'name'], ...entries.map(e => [e.student_id, e.name])]);
}
export function matchPdfs(entries: ManifestEntry[], filenames: string[]): { matched: { entry: ManifestEntry; file: string }[]; issues: Issue[] } {
  const issues: Issue[] = []; const byId = new Map(entries.map(e => [e.student_id.toLowerCase(), e]));
  const matched: { entry: ManifestEntry; file: string }[] = []; const used = new Set<string>();
  for (const f of filenames) {
    if (f.startsWith('.') || !/\.pdf$/i.test(f)) continue; // ignore hidden/non-PDF
    const stem = f.replace(/\.pdf$/i, '');
    const entry = byId.get(stem.toLowerCase());
    if (!entry) { issues.push({ kind: 'unmatched-pdf', message: `PDF has no manifest entry: ${f}`, student_id: stem }); continue; }
    if (used.has(entry.student_id.toLowerCase())) { issues.push({ kind: 'duplicate-pdf', message: `Duplicate PDF for student_id ${entry.student_id}: ${f}`, student_id: entry.student_id }); continue; }
    used.add(entry.student_id.toLowerCase()); matched.push({ entry, file: f });
  }
  for (const e of entries) if (!used.has(e.student_id.toLowerCase())) issues.push({ kind: 'missing-student', message: `No PDF for student_id ${e.student_id}`, student_id: e.student_id });
  return { matched, issues };
}

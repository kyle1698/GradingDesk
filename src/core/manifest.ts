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
    if (seen.has(id.toLowerCase())) issues.push({ kind: 'duplicate-id', message: `Duplicate student_id: ${id}`, student_id: id });
    seen.add(id.toLowerCase());
    if (!name) issues.push({ kind: 'blank-name', message: `Blank name for student_id ${id}`, student_id: id });
    entries.push({ student_id: id, name }); // string only: leading zeros preserved
  }
  return { entries, issues };
}
// A student belongs to one class per course. Lists the IDs shared by each set of classes, ignoring case like PDF matching does.
export function sharedIds(classes: { name: string; entries: ManifestEntry[] }[]): { classes: string[]; ids: string[] }[] {
  const byId = new Map<string, { id: string; classes: string[] }>();
  for (const c of classes) for (const { student_id } of c.entries) {
    const k = student_id.toLowerCase(), hit = byId.get(k) ?? { id: student_id, classes: [] };
    if (!hit.classes.includes(c.name)) hit.classes.push(c.name); byId.set(k, hit);
  }
  const groups = new Map<string, { classes: string[]; ids: string[] }>();
  for (const { id, classes: names } of byId.values()) {
    if (names.length < 2) continue;
    const k = JSON.stringify(names), group = groups.get(k) ?? { classes: names, ids: [] }; group.ids.push(id); groups.set(k, group);
  }
  return [...groups.values()];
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

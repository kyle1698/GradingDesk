import { parseCsv, toCsv } from './csv';
import type { GradeRow, GradeStatus, Issue, KeyDoc, Question } from './types';
// Points: dot separator only, decimals allowed, above max allowed, negatives rejected. Empty = ungraded.
export function parsePoints(raw: string): number | null {
  if (raw.trim() === '') return null;
  if (!/^\d+(\.\d+)?$/.test(raw.trim())) return null;
  return Number(raw.trim());
}
export function computeRow(student_id: string, name: string, points: Record<string, string>, questions: Question[], key: KeyDoc, opts: { orphaned?: boolean; stale?: boolean } = {}): GradeRow {
  const max = questions.reduce((s, q) => s + (key.maxPoints[q.id] ?? 0), 0);
  const vals = questions.map(q => parsePoints(points[q.id] ?? ''));
  const all = vals.every(v => v !== null);
  const status: GradeStatus = !all && vals.every(v => v === null) ? 'ungraded' : all ? 'graded' : 'partial';
  const fmt = (n: number) => String(Math.round(n * 100) / 100);
  const total = all ? fmt(vals.reduce((a, b) => a! + b!, 0)) : '';
  const percent = all && max > 0 ? fmt((Number(total) / max * 100)) : '';
  return { student_id, name, orphaned: opts.orphaned, stale: opts.stale, points, status,
    total: total === '' ? '' : String(total), max: String(max), percent: percent === '' ? '' : String(percent) };
}
export function gradebookHeader(questions: Question[]): string[] {
  return ['student_id', 'name', ...questions.map(q => `q_${q.id}`), 'total', 'max', 'percent', 'status', 'orphaned', 'stale'];
}
export function gradebookToCsv(rows: GradeRow[], questions: Question[]): string {
  return toCsv([gradebookHeader(questions), ...rows.map(r => [
    r.student_id, r.name, ...questions.map(q => r.points[q.id] ?? ''), r.total, r.max, r.percent, r.status, r.orphaned ? 'true' : '', r.stale ? 'true' : ''])]);
}
export function parseGradebook(text: string, questions: Question[], key: KeyDoc): { rows: GradeRow[]; issues: Issue[] } {
  const rows: GradeRow[] = []; const issues: Issue[] = [];
  const parsed = parseCsv(text); if (!parsed.length) return { rows, issues };
  const header = parsed[0].map(h => h.trim());
  const idx = (n: string) => header.indexOf(n);
  for (const r of parsed.slice(1)) {
    const id = (r[idx('student_id')] ?? '').trim();
    if (!id) { issues.push({ kind: 'malformed-row', message: 'Gradebook row with blank student_id skipped.' }); continue; }
    const points: Record<string, string> = {};
    for (const q of questions) { const v = r[idx(`q_${q.id}`)] ?? ''; if (v !== '' && parsePoints(v) === null) { issues.push({ kind: 'malformed-row', message: `Invalid points for ${id} q_${q.id}: ${v}`, student_id: id }); points[q.id] = ''; } else points[q.id] = v; }
    rows.push(computeRow(id, r[idx('name')] ?? '', points, questions, key, { orphaned: r[idx('orphaned')] === 'true', stale: r[idx('stale')] === 'true' }));
  }
  return { rows, issues };
}
export function mergeGradebook(existing: GradeRow[], incoming: GradeRow[], manifestIds: Set<string>): GradeRow[] {
  const byId = new Map(existing.map(r => [r.student_id, r]));
  for (const r of incoming) byId.set(r.student_id, r); // re-visit preserves: incoming carries prior points
  return [...byId.values()].map(r => ({ ...r, orphaned: !manifestIds.has(r.student_id) }));
}

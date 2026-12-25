import { parseCsv, toCsv } from './csv';
import type { Issue } from './types';
// Long-form: one row per student per assignment. Malformed rows skipped and reported.
export function compileCourse(files: { course: string; className: string; assignment: string; csv: string }[]): { csv: string; issues: Issue[] } {
  const issues: Issue[] = []; const out: (string | number)[][] = [['course', 'class', 'student_id', 'name', 'assignment', 'question_id', 'points', 'total', 'max', 'percent', 'status', 'orphaned', 'stale']];
  for (const f of files) {
    const rows = parseCsv(f.csv);
    if (!rows.length) continue;
    const h = rows[0].map(x => x.trim()); const idx = (n: string) => h.indexOf(n);
    if (idx('student_id') < 0 || idx('status') < 0) { issues.push({ kind: 'malformed', message: `${f.assignment}/${f.className}: missing student_id/status header` }); continue; }
    for (const r of rows.slice(1)) {
      const id = (r[idx('student_id')] ?? '').trim();
      if (!id) { issues.push({ kind: 'malformed-row', message: `${f.assignment}/${f.className}: blank student_id skipped` }); continue; }
      const qCols = h.filter(x => x.startsWith('q_'));
      if (!qCols.length) { issues.push({ kind: 'malformed-row', message: `${f.assignment}/${f.className}: no question columns for ${id}`, student_id: id }); continue; }
      for (const qc of qCols) out.push([f.course, f.className, id, r[idx('name')] ?? '', f.assignment, qc.slice(2), r[idx(qc)] ?? '', r[idx('total')] ?? '', r[idx('max')] ?? '', r[idx('percent')] ?? '', r[idx('status')] ?? '', r[idx('orphaned')] ?? '', r[idx('stale')] ?? '']);
    }
  }
  return { csv: toCsv(out), issues };
}

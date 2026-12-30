// Exact late-flag changes for session-only undo/redo. No gradebook snapshots or derived files.
import type { CourseBook } from './courseGradebook';

export interface LateChange { student_id: string; before: boolean; after: boolean }
export interface LateEntry { course: string; assignment: string; className: string; label: string; changes: LateChange[] }
type Details = Omit<LateEntry, 'changes'>;

// Records only flags the action actually changed, including flags set individually before a bulk action.
export function trackLate(book: CourseBook, details: Details, action: () => void): LateEntry | null {
  const rows = book.rows.filter(r => r.class === details.className);
  const before = new Map(rows.map(r => [r.student_id, !!r.segments[details.assignment]?.late]));
  action();
  const changes = rows.flatMap(r => {
    const was = before.get(r.student_id)!, now = !!r.segments[details.assignment]?.late;
    return was === now ? [] : [{ student_id: r.student_id, before: was, after: now }];
  });
  return changes.length ? { ...details, changes } : null;
}

// Refuses to overwrite a flag that changed outside the recorded history, then restores the requested side.
export function applyLateEntry(book: CourseBook, entry: LateEntry, direction: 'undo' | 'redo'): void {
  const expected = direction === 'undo' ? 'after' : 'before', restored = direction === 'undo' ? 'before' : 'after';
  const rows = new Map(book.rows.filter(r => r.class === entry.className).map(r => [r.student_id, r]));
  for (const c of entry.changes) {
    const seg = rows.get(c.student_id)?.segments[entry.assignment];
    if (!seg || seg.late !== c[expected]) throw new Error(`Can't ${direction} "${entry.label}": late flags in ${entry.className} have changed since. No changes were made.`);
  }
  for (const c of entry.changes) rows.get(c.student_id)!.segments[entry.assignment].late = c[restored];
}

// Decides which picked files belong to which student. Matches only on exact student_id
// (ignoring case); anything unclear is skipped with a reason, never guessed.
import { validateName } from './names';
import type { ManifestEntry } from './types';
export interface PickedFile { path: string; name: string }
export interface Submission extends ManifestEntry { path: string; className: string }

// Pass every class in the course, so a file for a class that isn't linked to the assignment can say so.
export function planSubmissions(files: PickedFile[], classes: { name: string; entries: ManifestEntry[]; linked: boolean }[]): { matches: Submission[]; skipped: string[] } {
  const skipped: string[] = []; const found = new Map<string, { file: PickedFile; sub: Submission }[]>();
  for (const file of files) {
    if (file.name.startsWith('.')) continue; // hidden files such as .DS_Store
    if (!/\.pdf$/i.test(file.name)) { skipped.push(`${file.name}: not a PDF`); continue; }
    const id = file.name.replace(/\.pdf$/i, '').trim().toLowerCase();
    const everywhere = classes.flatMap(c => c.entries.filter(e => e.student_id.toLowerCase() === id).map(e => ({ sub: { ...e, className: c.name }, linked: c.linked })));
    const hits = everywhere.filter(h => h.linked).map(h => h.sub);
    if (!everywhere.length) { skipped.push(`${file.name}: no student with this ID in the course`); continue; }
    if (!hits.length) { skipped.push(`${file.name}: this student is in ${everywhere.map(h => h.sub.className).join(', ')}, which isn't linked to this assignment`); continue; }
    if (hits.length > 1) { skipped.push(`${file.name}: matches more than one student (${hits.map(h => `${h.className}/${h.student_id}`).join(', ')}). Fix the class lists, then upload again`); continue; }
    if (validateName(hits[0].student_id)) { skipped.push(`${file.name}: student ID can't be used as a file name`); continue; }
    const key = `${hits[0].className}/${id}`;
    found.set(key, [...(found.get(key) ?? []), { file, sub: { ...hits[0], path: file.path } }]);
  }
  const matches: Submission[] = [];
  for (const same of found.values()) {
    if (same.length === 1) matches.push(same[0].sub);
    else skipped.push(`${same.map(s => s.file.path).join(' and ')}: more than one file for student ${same[0].sub.student_id}`);
  }
  return { matches, skipped };
}

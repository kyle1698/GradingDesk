import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { promises as fs } from 'fs';
import path from 'path';
import { validateName, assertUniqueCaseInsensitive } from '../core/names';
import { parseManifest, manifestToCsv } from '../core/manifest';
import { parseCourseGradebook, serializeCourseGradebook, addAssignment, linkClass, upsertGrade, applyManifestReplace, resetAssignmentGrades, recomputeAssignment, removeAssignment, restoreAssignment, extractClassRows, restoreClassRows, emptyBook, expectedHeader, type CourseBook, type Defs } from '../core/courseGradebook';
import { trashPath, updateRecents, pruneRecents, classRenameTargets, findCollisions } from '../core/workspace';
import type { GradeRow, KeyDoc, Question } from '../core/types';
import { validateAssignmentBundle } from '../core/bundle';

const defaultRoot = () => path.join(app.getPath('userData'), 'courses');
let currentRoot = defaultRoot();
const root = () => currentRoot;
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
async function loadSettings(): Promise<{ workspace?: string; recents?: string[] }> {
  try { return JSON.parse(await fs.readFile(settingsFile(), 'utf8')); } catch { return {}; }
}
async function saveSettings(s: { workspace?: string; recents?: string[] }) {
  await fs.mkdir(path.dirname(settingsFile()), { recursive: true });
  const tmp = `${settingsFile()}.tmp-${process.pid}`;
  await fs.writeFile(tmp, JSON.stringify(s, null, 2), 'utf8'); await fs.rename(tmp, settingsFile());
}
async function persistWorkspace() {
  const s = await loadSettings();
  const recents = pruneRecents(updateRecents(s.recents ?? [], currentRoot), p => { try { return require('fs').existsSync(p); } catch { return false; } });
  // existsSync check above is sync; pruneRecents expects predicate - use it (require available in CJS main)
  await saveSettings({ workspace: currentRoot, recents });
}
async function atomicWrite(file: string, data: string) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  await fs.writeFile(tmp, data, 'utf8'); await fs.rename(tmp, file);
}
async function listDir(dir: string): Promise<string[]> { try { return (await fs.readdir(dir, { withFileTypes: true })).filter(d => d.isFile()).map(d => d.name); } catch { return []; } }
async function listDirs(dir: string): Promise<string[]> { try { return (await fs.readdir(dir, { withFileTypes: true })).filter(d => d.isDirectory()).map(d => d.name); } catch { return []; } }
async function readJson<T>(file: string): Promise<T | null> { try { return JSON.parse(await fs.readFile(file, 'utf8')) as T; } catch { return null; } }
async function exists(p: string): Promise<boolean> { try { await fs.access(p); return true; } catch { return false; } }
function requireParent(dir: string, label: string) { /* checked async by callers */ }
async function assertDir(p: string, label: string) { if (!(await exists(p))) throw new Error(`${label} does not exist: ${p}`); }
async function assertUniqueIn(dir: string, name: string, kind: string, isDir: boolean) {
  const entries = isDir ? await listDirs(dir) : await listDir(dir);
  if (entries.some(n => n.toLowerCase() === name.toLowerCase())) throw new Error(`${kind} already exists: ${name}`);
}
async function moveToTrash(src: string, name: string) {
  const dest = trashPath(root(), name, new Date().toISOString());
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.rename(src, dest); return dest;
}
const gbFile = (course: string) => path.join(root(), course, 'gradebook.csv');
async function loadDefs(course: string): Promise<Defs> {
  const defs: Defs = {};
  for (const a of await listDirs(path.join(root(), course, 'assignments'))) {
    const t = await readJson<{ questions: Question[] }>(path.join(root(), course, 'assignments', a, 'template.json'));
    const k = await readJson<KeyDoc>(path.join(root(), course, 'assignments', a, 'key.json'));
    defs[a] = { questions: t?.questions ?? [], key: k ?? { maxPoints: {} } };
  }
  return defs;
}
async function loadBook(course: string): Promise<CourseBook> {
  const defs = await loadDefs(course);
  let text: string;
  try { text = await fs.readFile(gbFile(course), 'utf8'); }
  catch (e: any) {
    if (e?.code === 'ENOENT') return emptyBook();
    throw new Error(`Cannot read gradebook for course '${course}' at ${gbFile(course)}: ${e?.message ?? e}`);
  }
  try { return parseCourseGradebook(text, defs); }
  catch (e: any) {
    // Never silently fall back to an empty book: that hides the real problem
    // (e.g. an assignment folder with no column group) behind "Unknown assignment".
    const actual = text.split(/\r?\n/, 1)[0] ?? '';
    throw new Error(`Gradebook for course '${course}' at ${gbFile(course)} does not match the assignments on disk (${Object.keys(defs).join(', ') || 'none'}): ${e?.message ?? e}. Expected header: ${expectedHeader(defs).join(',')}. Actual first line: ${actual}. No changes were made.`);
  }
}
async function saveBook(course: string, book: CourseBook) { await atomicWrite(gbFile(course), serializeCourseGradebook(book, book.defs)); }
async function gradedCountFor(course: string, assignment: string) {
  const book = await loadBook(course);
  return book.rows.filter(r => { const s = r.segments[assignment]; return s?.present && Object.values(s.points).some(v => v !== ''); }).length;
}
async function saveAssignmentDef(course: string, assignment: string, questions: Question[], key: KeyDoc, opts: { resetGrades?: boolean } = {}) {
  const base = path.join(root(), course, 'assignments', assignment);
  const old = await readJson<{ questions: Question[] }>(path.join(base, 'template.json'));
  const book = await loadBook(course);
  const idsChanged = old ? JSON.stringify(old.questions.map(q => q.id).sort()) !== JSON.stringify(questions.map(q => q.id).sort()) : false;
  if (idsChanged && !opts.resetGrades && book.rows.some(r => { const s = r.segments[assignment]; return s?.present && Object.values(s.points).some(v => v !== ''); }))
    throw new Error('adding/removing questions will reset all grades for this assignment');
  await atomicWrite(path.join(base, 'template.json'), JSON.stringify({ questions }, null, 2));
  await atomicWrite(path.join(base, 'key.json'), JSON.stringify(key, null, 2));
  if (idsChanged) { if (opts.resetGrades) resetAssignmentGrades(book, assignment); else for (const r of book.rows) { const s = r.segments[assignment]; if (s?.present) s.stale = true; } }
  else if (old && JSON.stringify(old.questions) !== JSON.stringify(questions)) for (const r of book.rows) { const s = r.segments[assignment]; if (s?.present) s.stale = true; }
  recomputeAssignment(book, assignment, questions, key); await saveBook(course, book);
}
async function readManifestEntries(course: string, className: string) {
  try { return parseManifest(await fs.readFile(path.join(root(), course, 'manifests', `${className}.csv`), 'utf8')); } catch { return { entries: [] as { student_id: string; name: string }[], issues: [{ kind: 'missing', message: `Missing manifest for class ${className}` }] }; }
}
function assertManifestOk(r: { issues: { kind: string }[] }) { if (r.issues.some(i => i.kind === 'missing-headers')) throw new Error('Manifest requires student_id and name headers.'); }

ipcMain.handle('app:root', () => root());
ipcMain.handle('fs:pick-directory', async () => (await dialog.showOpenDialog({ properties: ['openDirectory'] })).filePaths[0] ?? null);
ipcMain.handle('fs:pick-files', async (_e, filters: { name: string; extensions: string[] }[]) => (await dialog.showOpenDialog({ properties: ['multiSelections'], filters })).filePaths);

// Workspaces
ipcMain.handle('workspace:current', async () => { const s = await loadSettings(); return { path: currentRoot, default: defaultRoot(), recents: pruneRecents(s.recents ?? [], p => { try { return require('fs').existsSync(p); } catch { return false; } }) }; });
ipcMain.handle('workspace:recent', async (_e, p: string) => {
  if (!(await exists(p))) throw new Error(`Workspace folder does not exist: ${p}`);
  currentRoot = p; await persistWorkspace(); return { path: currentRoot, default: defaultRoot() };
});
ipcMain.handle('workspace:open', async () => {
  const r = await dialog.showOpenDialog({ properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = r.filePaths[0];
  if (!(await exists(p))) throw new Error(`Workspace folder does not exist: ${p}`);
  currentRoot = p; await persistWorkspace(); return { path: currentRoot, default: defaultRoot() };
});
ipcMain.handle('workspace:new', async () => {
  const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = r.filePaths[0];
  const entries = await fs.readdir(p).catch(() => [] as string[]);
  if (entries.length) {
    const c = await dialog.showMessageBox({ type: 'warning', buttons: ['Cancel', 'Use anyway'], defaultId: 1, message: "This folder isn't empty. Use it as a workspace anyway?" });
    if (c.response !== 1) return null;
  }
  try { await fs.mkdir(path.join(p, '.keep'), { recursive: true }); } catch { throw new Error(`Workspace folder is not writable: ${p}`); }
  currentRoot = p; await persistWorkspace(); return { path: currentRoot, default: defaultRoot() };
});
ipcMain.handle('workspace:reset', async () => { currentRoot = defaultRoot(); await fs.mkdir(currentRoot, { recursive: true }); await persistWorkspace(); return { path: currentRoot, default: defaultRoot() }; });

// Courses / assignments / classes
ipcMain.handle('course:create', async (_e, name: string) => {
  const err = validateName(name); if (err) throw new Error(err);
  await assertUniqueIn(root(), name, 'Course', true);
  const dir = path.join(root(), name);
  await fs.mkdir(path.join(dir, 'manifests'), { recursive: true }); await fs.mkdir(path.join(dir, 'assignments'), { recursive: true });
  await atomicWrite(gbFile(name), serializeCourseGradebook(emptyBook(), {})); return dir;
});
ipcMain.handle('course:list', async () => (await listDirs(root())).filter(n => !n.startsWith('.')).sort());
ipcMain.handle('assignment:create', async (_e, course: string, name: string) => {
  const err = validateName(name); if (err) throw new Error(err);
  await assertDir(path.join(root(), course), 'Course');
  await assertUniqueIn(path.join(root(), course, 'assignments'), name, 'Assignment', true);
  const base = path.join(root(), course, 'assignments', name);
  // Load first: if the gradebook is unreadable, fail loudly without leaving
  // a folder behind that would make every later load fail too.
  const book = await loadBook(course);
  await fs.mkdir(base, { recursive: true });
  addAssignment(book, name, [], { maxPoints: {} }); await saveBook(course, book);
  return base;
});
ipcMain.handle('assignment:list', async (_e, course: string) => (await listDirs(path.join(root(), course, 'assignments'))).sort());
ipcMain.handle('class:create', async (_e, course: string, name: string) => {
  const err = validateName(name); if (err) throw new Error(err);
  await assertDir(path.join(root(), course), 'Course');
  const manifests = await listDir(path.join(root(), course, 'manifests'));
  if (manifests.some(f => f.replace(/\.csv$/i, '').toLowerCase() === name.toLowerCase())) throw new Error(`Class already exists: ${name}`);
  await atomicWrite(path.join(root(), course, 'manifests', `${name}.csv`), manifestToCsv([]));
  return name;
});
ipcMain.handle('assignment:linked', async (_e, course: string, assignment: string) => {
  const book = await loadBook(course);
  const out = [];
  for (const name of (await listDirs(path.join(root(), course, 'assignments', assignment))).sort()) {
    if (!(await exists(path.join(root(), course, 'manifests', `${name}.csv`)))) continue;
    out.push({ name, gradedCount: book.rows.filter(r => r.class === name && r.segments[assignment]?.present && Object.values(r.segments[assignment].points).some(v => v !== '')).length });
  }
  return out;
});
ipcMain.handle('class:list', async (_e, course: string) => {
  const out: { name: string; count: number }[] = [];
  for (const f of (await listDir(path.join(root(), course, 'manifests'))).filter(f => /\.csv$/i.test(f)).sort()) {
    const m = await readManifestEntries(course, f.replace(/\.csv$/i, '')); out.push({ name: f.replace(/\.csv$/i, ''), count: m.entries.length });
  }
  return out;
});
ipcMain.handle('manifest:preview', async (_e, course: string, className: string, csvText: string) => {
  const r = parseManifest(csvText); assertManifestOk(r);
  const old = await readManifestEntries(course, className);
  const book = await loadBook(course);
  const seen = new Set<string>(); const entries = r.entries.filter(e => !seen.has(e.student_id) && seen.add(e.student_id));
  const { added, removed, renamed } = applyManifestReplace(JSON.parse(JSON.stringify(book)), className, old.entries, entries);
  return { added, removed, renamed, issues: r.issues, entries: r.entries };
});
ipcMain.handle('manifest:replace', async (_e, course: string, className: string, csvText: string) => {
  const r = parseManifest(csvText); assertManifestOk(r);
  const old = await readManifestEntries(course, className);
  const seen = new Set<string>(); const entries = r.entries.filter(e => !seen.has(e.student_id) && seen.add(e.student_id));
  const book = await loadBook(course);
  const res = applyManifestReplace(book, className, old.entries, entries);
  await atomicWrite(path.join(root(), course, 'manifests', `${className}.csv`), manifestToCsv(entries));
  await saveBook(course, res.book);
  return { ...res, entries, issues: r.issues };
});
ipcMain.handle('manifest:read', async (_e, course: string, className: string) => readManifestEntries(course, className));
ipcMain.handle('fs:read-text', async (_e, file: string) => fs.readFile(file, 'utf8'));
ipcMain.handle('assignment:link', async (_e, course: string, assignment: string, className: string) => {
  if (!(await exists(path.join(root(), course, 'manifests', `${className}.csv`)))) throw new Error(`Cannot link: no manifest for class ${className} in course '${course}'`);
  const base = path.join(root(), course, 'assignments', assignment);
  if (!(await exists(base))) throw new Error(`Cannot link: assignment '${assignment}' does not exist for course '${course}' (no folder at ${base}). Create it with + New first.`);
  const m = await readManifestEntries(course, className);
  const book = await loadBook(course); // parse errors surface verbatim, with expected vs. actual header
  if (!book.order.includes(assignment)) throw new Error(`Cannot link: assignment '${assignment}' exists on disk at ${base} but has no column group in ${gbFile(course)} (gradebook assignments: ${book.order.join(', ') || 'none'}). Create it via + New so its column group is added, then link again.`);
  linkClass(book, assignment, className, m.entries);
  await fs.mkdir(path.join(base, className), { recursive: true });
  await saveBook(course, book);
});
ipcMain.handle('assignment:unlink', async (_e, course: string, assignment: string, className: string) => {
  const dir = path.join(root(), course, 'assignments', assignment, className);
  const pdfCount = (await listDir(dir)).filter(f => /\.pdf$/i.test(f)).length;
  const book = await loadBook(course);
  const gradedCount = book.rows.filter(r => r.class === className && r.segments[assignment]?.present && Object.values(r.segments[assignment].points).some(v => v !== '')).length;
  for (const r of book.rows) if (r.class === className) delete r.segments[assignment];
  if (await exists(dir)) await moveToTrash(dir, `${assignment}-${className}`);
  await saveBook(course, book);
  return { pdfCount, gradedCount };
});
ipcMain.handle('grade:read', async (_e, course: string, assignment: string, className: string, student_id: string) => {
  const book = await loadBook(course); const row = book.rows.find(r => r.class === className && r.student_id === student_id);
  return row?.segments[assignment] ?? { present: false, points: {}, stale: false };
});
ipcMain.handle('grade:save', async (_e, course: string, assignment: string, className: string, student_id: string, points: Record<string, string>) => {
  const base = path.join(root(), course, 'assignments', assignment);
  const t = await readJson<{ questions: Question[] }>(path.join(base, 'template.json')); const k = await readJson<KeyDoc>(path.join(base, 'key.json'));
  if (!t || !k) throw new Error('Template and key must be saved before grading.');
  const book = await loadBook(course); upsertGrade(book, className, student_id, assignment, points, t.questions, k); await saveBook(course, book);
  return book.rows.find(r => r.class === className && r.student_id === student_id)?.segments[assignment];
});
ipcMain.handle('template:save', async (_e, course: string, assignment: string, questions: Question[], key: KeyDoc, opts: { resetGrades?: boolean } = {}) => {
  if (!key) throw new Error('template:save requires key.');
  await saveAssignmentDef(course, assignment, questions, key, opts);
});

ipcMain.handle('assignment:read', async (_e, course: string, assignment: string) => {
  const base = path.join(root(), course, 'assignments', assignment);
  const template = await readJson<{ questions: Question[] }>(path.join(base, 'template.json'));
  const key = await readJson<KeyDoc>(path.join(base, 'key.json'));
  return { template, key, hasTemplatePdf: (await listDir(base)).includes('template.pdf'), hasKeyPdf: (await listDir(base)).includes('key.pdf'), gradedCount: await gradedCountFor(course, assignment) };
});
ipcMain.handle('gda:export', async (_e, course: string, assignment: string) => {
  const base = path.join(root(), course, 'assignments', assignment);
  const r = await dialog.showSaveDialog({ title: 'Export .gda bundle', defaultPath: `${assignment}.gda` });
  if (r.canceled || !r.filePath) return null;
  const dest = r.filePath.endsWith('.gda') ? r.filePath : `${r.filePath}.gda`;
  if (await exists(dest)) { const c = await dialog.showMessageBox({ type: 'warning', buttons: ['Cancel', 'Overwrite'], defaultId: 0, message: `Overwrite existing ${dest}?` }); if (c.response !== 1) return null; await fs.rm(dest, { recursive: true, force: true }); }
  await fs.mkdir(dest, { recursive: true });
  for (const f of ['template.pdf', 'key.pdf', 'template.json', 'key.json']) { if (!(await exists(path.join(base, f)))) throw new Error(`Cannot export: missing ${f}`); await fs.copyFile(path.join(base, f), path.join(dest, f)); }
  return dest;
});
ipcMain.handle('gda:import', async (_e, course: string, assignment: string, dir: string) => {
  const template = await readJson(path.join(dir, 'template.json')); const key = await readJson(path.join(dir, 'key.json'));
  if (!template || !key) throw new Error('Invalid .gda bundle: missing template.json or key.json.');
  const { questions, key: validatedKey } = validateAssignmentBundle(template, key);
  if (!(await exists(path.join(dir, 'template.pdf')))) throw new Error('Invalid .gda bundle: template.pdf is required.');
  const base = path.join(root(), course, 'assignments', assignment);
  await fs.mkdir(base, { recursive: true });
  await fs.copyFile(path.join(dir, 'template.pdf'), path.join(base, 'template.pdf'));
  if (await exists(path.join(dir, 'key.pdf'))) await fs.copyFile(path.join(dir, 'key.pdf'), path.join(base, 'key.pdf'));
  await saveAssignmentDef(course, assignment, questions, validatedKey);
  return { questions, key: validatedKey };
});
ipcMain.handle('pdf:copy', async (_e, src: string, course: string, assignment: string, destName: string) => {
  const dest = path.join(root(), course, 'assignments', assignment, destName);
  await fs.mkdir(path.dirname(dest), { recursive: true }); await fs.copyFile(src, dest); return dest;
});
ipcMain.handle('pdf:list', async (_e, course: string, assignment: string, className: string) => listDir(path.join(root(), course, 'assignments', assignment, className)));
// pdf:read(course, assignment, file, className='') — empty className reads assignment root (template/key PDFs).
ipcMain.handle('pdf:read', async (_e, course: string, assignment: string, file: string, className = '') => {
  const buf = await fs.readFile(className ? path.join(root(), course, 'assignments', assignment, className, file) : path.join(root(), course, 'assignments', assignment, file));
  return buf.toString('base64');
});
// Soft delete + rename
ipcMain.handle('course:delete', async (_e, course: string) => moveToTrash(path.join(root(), course), course));
ipcMain.handle('assignment:delete', async (_e, course: string, assignment: string) => {
  const book = await loadBook(course); const { book: nb, segment } = removeAssignment(book, assignment); await saveBook(course, nb);
  const dest = trashPath(root(), assignment, new Date().toISOString());
  await fs.mkdir(dest, { recursive: true });
  await fs.writeFile(path.join(dest, 'gradebook-segment.json'), JSON.stringify({ course, assignment, segment }, null, 2), 'utf8');
  await fs.rename(path.join(root(), course, 'assignments', assignment), path.join(dest, 'folder'));
  return dest;
});
ipcMain.handle('class:delete', async (_e, course: string, className: string) => {
  const book = await loadBook(course); const { book: nb, rows } = extractClassRows(book, className); await saveBook(course, nb);
  const dest = trashPath(root(), className, new Date().toISOString());
  await fs.mkdir(dest, { recursive: true });
  await fs.writeFile(path.join(dest, 'gradebook-rows.json'), JSON.stringify({ course, className, rows }, null, 2), 'utf8');
  const manifest = path.join(root(), course, 'manifests', `${className}.csv`);
  if (await exists(manifest)) await fs.rename(manifest, path.join(dest, 'manifest.csv'));
  for (const a of await listDirs(path.join(root(), course, 'assignments'))) {
    const folder = path.join(root(), course, 'assignments', a, className);
    if (await exists(folder)) await fs.rename(folder, path.join(dest, a));
  }
  return dest;
});
async function renameChecked(from: string, to: string, label: string) {
  const err = validateName(path.basename(to)); if (err) throw new Error(err);
  if (await exists(to)) throw new Error(`${label} already exists: ${path.basename(to)}`);
  await fs.rename(from, to);
}
ipcMain.handle('course:rename', async (_e, course: string, newName: string) => {
  const err = validateName(newName); if (err) throw new Error(err);
  await assertUniqueIn(root(), newName, 'Course', true);
  await renameChecked(path.join(root(), course), path.join(root(), newName), 'Course');
});
ipcMain.handle('assignment:rename', async (_e, course: string, assignment: string, newName: string) => {
  const err = validateName(newName); if (err) throw new Error(err);
  await assertUniqueIn(path.join(root(), course, 'assignments'), newName, 'Assignment', true);
  await renameChecked(path.join(root(), course, 'assignments', assignment), path.join(root(), course, 'assignments', newName), 'Assignment');
});
ipcMain.handle('class:rename', async (_e, course: string, oldName: string, newName: string) => {
  const err = validateName(newName); if (err) throw new Error(err);
  const assignments = await listDirs(path.join(root(), course, 'assignments'));
  const targets = classRenameTargets(assignments, oldName, newName);
  // Collect first, fail before moving if any target collides (case-insensitive check via existing names).
  const existing = new Set<string>();
  for (const t of targets) { const p = path.join(root(), course, t.to); if (await exists(p)) existing.add(t.to); }
  const collisions = findCollisions(targets, existing);
  if (collisions.length) throw new Error(`Rename target already exists: ${collisions[0]}`);
  for (const t of targets) { const from = path.join(root(), course, t.from); if (await exists(from)) await fs.rename(from, path.join(root(), course, t.to)); }
  const book = await loadBook(course); for (const r of book.rows) if (r.class === oldName) r.class = newName; await saveBook(course, book);
});
ipcMain.handle('trash:list', async () => (await listDirs(path.join(root(), '.trash'))).sort());
ipcMain.handle('trash:restore', async (_e, entry: string) => {
  const src = path.join(root(), '.trash', entry);
  if (!(await exists(src))) throw new Error(`Trash entry missing: ${entry}`);
  const segFile = path.join(src, 'gradebook-segment.json');
  if (await exists(segFile)) {
    const meta = JSON.parse(await fs.readFile(segFile, 'utf8'));
    if (await exists(path.join(root(), meta.course, 'assignments', meta.assignment))) throw new Error(`Restore collision: assignment already exists: ${meta.assignment}`);
    const book = await loadBook(meta.course);
    const t = await readJson<{ questions: Question[] }>(path.join(src, 'folder', 'template.json')); const k = await readJson<KeyDoc>(path.join(src, 'folder', 'key.json'));
    book.defs[meta.assignment] = { questions: t?.questions ?? [], key: k ?? { maxPoints: {} } };
    restoreAssignment(book, meta.segment); await saveBook(meta.course, book);
    await fs.rename(path.join(src, 'folder'), path.join(root(), meta.course, 'assignments', meta.assignment));
    await fs.rm(src, { recursive: true, force: true }); return meta.assignment;
  }
  const rowsFile = path.join(src, 'gradebook-rows.json');
  if (await exists(rowsFile)) {
    const meta = JSON.parse(await fs.readFile(rowsFile, 'utf8'));
    if (await exists(path.join(root(), meta.course, 'manifests', `${meta.className}.csv`))) throw new Error(`Restore collision: class already exists: ${meta.className}`);
    const book = await loadBook(meta.course); restoreClassRows(book, meta.rows); await saveBook(meta.course, book);
    if (await exists(path.join(src, 'manifest.csv'))) await fs.rename(path.join(src, 'manifest.csv'), path.join(root(), meta.course, 'manifests', `${meta.className}.csv`));
    for (const a of await listDirs(path.join(src))) { if (a === 'gradebook-rows.json') continue; const dest = path.join(root(), meta.course, 'assignments', a, meta.className); await fs.mkdir(path.dirname(dest), { recursive: true }); await fs.rename(path.join(src, a), dest); }
    await fs.rm(src, { recursive: true, force: true }); return meta.className;
  }
  const name = entry.replace(/^\d{4}-\d{2}-\d{2}T[\d-]+-/, '');
  const dest = path.join(root(), name);
  if (await exists(dest)) throw new Error(`Restore target already exists: ${name}`);
  await fs.rename(src, dest); return dest;
});

let mainWin: BrowserWindow | null = null;
ipcMain.handle('window:set-min-width', (_e, minWidth: number) => {
  if (!Number.isInteger(minWidth) || minWidth < 500) throw new Error(`Invalid minWidth: ${minWidth}`);
  if (!mainWin || mainWin.isDestroyed()) throw new Error('No main window');
  mainWin.setMinimumSize(minWidth, 400);
});
function createWindow() {
  const win = new BrowserWindow({ width: 1280, height: 860, minWidth: 500, minHeight: 400, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false } });
  mainWin = win;
  win.loadURL(process.env.VITE_DEV_SERVER_URL ?? 'file://' + path.join(__dirname, '../../../dist/index.html'));
  if (process.env.GRADINGAPP_SCREENSHOT) {
    win.webContents.on('did-finish-load', async () => {
      await new Promise(r => setTimeout(r, 800));
      const img = await win.webContents.capturePage();
      await fs.writeFile(process.env.GRADINGAPP_SCREENSHOT!, img.toPNG());
      app.quit();
    });
  }
}
app.whenReady().then(async () => {
  const s = await loadSettings();
  if (s.workspace && await exists(s.workspace)) currentRoot = s.workspace;
  await fs.mkdir(currentRoot, { recursive: true });
  createWindow();
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

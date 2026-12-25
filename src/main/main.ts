import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { promises as fs } from 'fs';
import path from 'path';
import { validateName, assertUniqueCaseInsensitive } from '../core/names';
import { parseManifest, manifestToCsv } from '../core/manifest';
import { gradebookToCsv, parseGradebook, computeRow, mergeGradebook } from '../core/gradebook';
import { compileCourse } from '../core/compiler';
import { trashPath, updateRecents, pruneRecents, classRenameTargets, findCollisions } from '../core/workspace';
import type { GradeRow, KeyDoc, Question } from '../core/types';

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
  return dir;
});
ipcMain.handle('course:list', async () => (await listDirs(root())).filter(n => !n.startsWith('.')).sort());
ipcMain.handle('assignment:create', async (_e, course: string, name: string) => {
  const err = validateName(name); if (err) throw new Error(err);
  await assertDir(path.join(root(), course), 'Course');
  await assertUniqueIn(path.join(root(), course, 'assignments'), name, 'Assignment', true);
  const base = path.join(root(), course, 'assignments', name);
  await fs.mkdir(path.join(base, 'gradebook'), { recursive: true }); return base;
});
ipcMain.handle('assignment:list', async (_e, course: string) => (await listDirs(path.join(root(), course, 'assignments'))).sort());
ipcMain.handle('class:create', async (_e, course: string, name: string) => {
  const err = validateName(name); if (err) throw new Error(err);
  await assertDir(path.join(root(), course), 'Course');
  await assertUniqueIn(path.join(root(), course, 'manifests'), `${name}.csv`, 'Class', false);
  const file = path.join(root(), course, 'manifests', `${name}.csv`);
  await atomicWrite(file, manifestToCsv([])); return file; // header-only, no assignment folder
});
ipcMain.handle('class:list', async (_e, course: string) => (await listDir(path.join(root(), course, 'manifests'))).filter(f => /\.csv$/i.test(f)).map(f => f.replace(/\.csv$/i, '')).sort());
ipcMain.handle('manifest:import', async (_e, course: string, className: string, csvText: string) => {
  const err = validateName(className); if (err) throw new Error(err);
  await assertDir(path.join(root(), course), 'Course');
  const { entries, issues } = parseManifest(csvText);
  const file = path.join(root(), course, 'manifests', `${className}.csv`);
  await atomicWrite(file, manifestToCsv(entries)); return { entries, issues, file };
});
ipcMain.handle('manifest:read', async (_e, course: string, className: string) => {
  try { return parseManifest(await fs.readFile(path.join(root(), course, 'manifests', `${className}.csv`), 'utf8')); } catch { return { entries: [], issues: [{ kind: 'missing', message: `Missing manifest for class ${className}` }] }; }
});
ipcMain.handle('template:save', async (_e, course: string, assignment: string, questions: Question[]) => {
  await atomicWrite(path.join(root(), course, 'assignments', assignment, 'template.json'), JSON.stringify({ questions }, null, 2));
});
ipcMain.handle('key:save', async (_e, course: string, assignment: string, key: KeyDoc) => {
  await atomicWrite(path.join(root(), course, 'assignments', assignment, 'key.json'), JSON.stringify(key, null, 2));
});
ipcMain.handle('assignment:read', async (_e, course: string, assignment: string) => {
  const base = path.join(root(), course, 'assignments', assignment);
  const template = await readJson<{ questions: Question[] }>(path.join(base, 'template.json'));
  const key = await readJson<KeyDoc>(path.join(base, 'key.json'));
  return { template, key, hasTemplatePdf: (await listDir(base)).includes('template.pdf'), hasKeyPdf: (await listDir(base)).includes('key.pdf') };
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
ipcMain.handle('gradebook:save', async (_e, course: string, assignment: string, className: string, rows: GradeRow[], questions: Question[], key: KeyDoc, manifestIds: string[]) => {
  const file = path.join(root(), course, 'assignments', assignment, 'gradebook', `${className}.csv`);
  let existing: GradeRow[] = [];
  try { existing = parseGradebook(await fs.readFile(file, 'utf8'), questions, key).rows; } catch { /* first save */ }
  const merged = mergeGradebook(existing, rows, new Set(manifestIds));
  await atomicWrite(file, gradebookToCsv(merged, questions)); return merged;
});
ipcMain.handle('gradebook:read', async (_e, course: string, assignment: string, className: string, questions: Question[], key: KeyDoc) => {
  try { return parseGradebook(await fs.readFile(path.join(root(), course, 'assignments', assignment, 'gradebook', `${className}.csv`), 'utf8'), questions, key); } catch { return { rows: [], issues: [] }; }
});
ipcMain.handle('compile:course', async (_e, course: string) => {
  const base = path.join(root(), course, 'assignments'); const files: any[] = [];
  for (const a of await fs.readdir(base, { withFileTypes: true }).catch(() => [] as any[])) {
    if (!a.isDirectory()) continue;
    for (const g of await fs.readdir(path.join(base, a.name, 'gradebook'), { withFileTypes: true }).catch(() => [] as any[])) {
      if (g.isFile() && /\.csv$/i.test(g.name)) files.push({ course, className: g.name.replace(/\.csv$/i, ''), assignment: a.name, csv: await fs.readFile(path.join(base, a.name, 'gradebook', g.name), 'utf8') });
    }
  }
  const { csv, issues } = compileCourse(files);
  await atomicWrite(path.join(root(), course, 'gradebook.csv'), csv); return { csv, issues };
});

// Soft delete + rename
ipcMain.handle('course:delete', async (_e, course: string) => moveToTrash(path.join(root(), course), course));
ipcMain.handle('assignment:delete', async (_e, course: string, assignment: string) => moveToTrash(path.join(root(), course, 'assignments', assignment), assignment));
ipcMain.handle('class:delete', async (_e, course: string, className: string) => {
  const moved: string[] = [];
  const manifest = path.join(root(), course, 'manifests', `${className}.csv`);
  if (await exists(manifest)) moved.push(await moveToTrash(manifest, `${className}.csv`));
  for (const a of await listDirs(path.join(root(), course, 'assignments'))) {
    const folder = path.join(root(), course, 'assignments', a, className);
    if (await exists(folder)) moved.push(await moveToTrash(folder, `${a}-${className}`));
    const gb = path.join(root(), course, 'assignments', a, 'gradebook', `${className}.csv`);
    if (await exists(gb)) moved.push(await moveToTrash(gb, `${a}-gradebook-${className}.csv`));
  }
  return moved;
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
});
ipcMain.handle('trash:list', async () => (await listDirs(path.join(root(), '.trash'))).sort());
ipcMain.handle('trash:restore', async (_e, entry: string) => {
  const src = path.join(root(), '.trash', entry);
  if (!(await exists(src))) throw new Error(`Trash entry missing: ${entry}`);
  const name = entry.replace(/^\d{4}-\d{2}-\d{2}T[\d-]+-/, '');
  // Restore to workspace root only for course-like entries; class/assignment restores need context — restore as root folder if not a file, else manifest.
  const dest = path.join(root(), name);
  if (await exists(dest)) throw new Error(`Restore target already exists: ${name}`);
  await fs.rename(src, dest); return dest;
});

function createWindow() {
  const win = new BrowserWindow({ width: 1280, height: 860, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false } });
  win.loadURL(process.env.VITE_DEV_SERVER_URL ?? 'file://' + path.join(__dirname, '../../../dist/index.html'));
}
app.whenReady().then(async () => {
  const s = await loadSettings();
  if (s.workspace && await exists(s.workspace)) currentRoot = s.workspace;
  await fs.mkdir(currentRoot, { recursive: true });
  createWindow();
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

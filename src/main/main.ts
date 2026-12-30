// Main process: all file access, one IPC handler per action.
// gradebook.csv is the only record of questions, max points and scores. Every assignment in it needs its folder in
// assignments/, so a handler that adds, renames or removes one must do both.
import { createHash } from 'crypto';
import { app, BrowserWindow, dialog, ipcMain, Menu, screen, shell, type IpcMainInvokeEvent, type OpenDialogOptions } from 'electron';
import { constants, existsSync, readFileSync, renameSync, writeFileSync, promises as fs } from 'fs';
import path from 'path';
import { validateName } from '../core/names';
import { parseManifest, manifestToCsv, matchPdfs, sharedIds } from '../core/manifest';
import { parseCourseGradebook, serializeCourseGradebook, addAssignment, linkClass, upsertGrade, applyManifestReplace, syncClass, applyKey, pointsLost, renameAssignment, removeAssignment, restoreAssignment, extractClassRows, restoreClassRows, emptyBook, isMissing, markSubmitted, setLate, markMissingLate, clearLate, hasPoints, gradedQuestions, flagGraded, recheckAll, confirmAllRechecks, type CourseBook, type Defs, type Segment } from '../core/courseGradebook';
import { trashPath, updateRecents, pruneRecents, classRenameTargets, findCollisions } from '../core/workspace';
import { ALIGN_VERSION, type PageFit } from '../core/align';
import { validateMarks, type Stroke } from '../core/marks';
import { buildMarkedPdf } from './markedPdf';
import type { AnswerKey, ManifestEntry } from '../core/types';
import { boxesOf, validateAnswerKey, validateBoxes, withBoxes } from '../core/answerKey';
import { buildGradebook } from '../core/finalGrades';
import type { Curve } from '../core/curve';
import { needsRelease, pickChoices, pickDue, renameClassInRules, renameInRules, rulesFromFile, rulesToFile, setChoice, setCurve, setDue, sharedByAll, validateRules, withAssignment, withChoices, withDue, withoutAssignment, withoutChoices, withoutDue, type Choice, type GradebookRules } from '../core/gradebookRules';
import { applyLateEntry, trackLate, type LateEntry } from '../core/lateHistory';
import { questionsWithoutBox, questionsWithoutPoints } from '../core/regions';
import { isLocked, lockedMessage } from '../core/support';
import { usableWindowState, type WindowState } from '../core/windowState';
import { planSubmissions, type PickedFile, type Submission } from '../core/submissions';

type Settings = { workspace?: string; recents?: string[]; home?: string }; // home: the default workspace the user chose
// Used until a default is chosen. Version 0.1.0 test copies kept courses here, so it still opens if it has any.
const hiddenRoot = () => path.join(app.getPath('userData'), 'courses');
const suggestedRoot = () => path.join(app.getPath('documents'), 'GradingDesk');
let currentRoot = hiddenRoot();
const root = () => currentRoot;
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
type StoredLateEntry = LateEntry & { root: string };
const LATE_HISTORY_LIMIT = 50; // per course, in memory only; a bulk class action is one entry
let latePast: StoredLateEntry[] = [], lateFuture: StoredLateEntry[] = [];
function resetLateHistory(course?: string) {
  latePast = course ? latePast.filter(e => e.course !== course) : []; lateFuture = course ? lateFuture.filter(e => e.course !== course) : [];
}
function rememberLate(entry: LateEntry | null) {
  if (!entry) return;
  const same = (e: StoredLateEntry) => e.root === root() && e.course === entry.course;
  const others = latePast.filter(e => !same(e)), mine = [...latePast.filter(same), { ...entry, root: root() }].slice(-LATE_HISTORY_LIMIT);
  latePast = [...others, ...mine]; lateFuture = lateFuture.filter(e => !same(e));
}
const courseDir = (course: string) => path.join(root(), course);
const assignmentDir = (course: string, assignment: string) => path.join(root(), course, 'assignments', assignment);
const manifestFile = (course: string, className: string) => path.join(root(), course, 'manifests', `${className}.csv`);
const gbFile = (course: string) => path.join(root(), course, 'gradebook.csv');

// Resolves to the fallback only when the path doesn't exist; every other failure is thrown.
async function ifMissing<T>(work: Promise<T>, fallback: T): Promise<T> {
  try { return await work; } catch (e: any) { if (e?.code === 'ENOENT') return fallback; throw e; }
}
// On Windows, antivirus and sync apps briefly hold files that were just written, so give them a moment before giving up.
async function rename(from: string, to: string) {
  for (let tries = process.platform === 'win32' ? 10 : 0; ; tries--) {
    try { return await fs.rename(from, to); } catch (e) { if (!tries || !isLocked(e)) throw e; await new Promise(r => setTimeout(r, 100)); }
  }
}
async function replaceWith(tmp: string, file: string) {
  try { await rename(tmp, file); } catch (e) { await fs.rm(tmp, { force: true }).catch(() => {}); throw e; } // a leftover temp file matters less than the error itself
}
async function atomicWrite(file: string, data: string | Uint8Array) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  await fs.writeFile(tmp, data); await replaceWith(tmp, file);
}
async function atomicCopy(src: string, dest: string) {
  if (path.resolve(src) === path.resolve(dest)) return;
  await fs.mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.tmp-${process.pid}`;
  await fs.copyFile(src, tmp); await replaceWith(tmp, dest);
}
const listDir = async (dir: string) => (await ifMissing(fs.readdir(dir, { withFileTypes: true }), [])).filter(d => d.isFile()).map(d => d.name);
const listDirs = async (dir: string) => (await ifMissing(fs.readdir(dir, { withFileTypes: true }), [])).filter(d => d.isDirectory()).map(d => d.name);
async function assertDir(p: string, label: string) { if (!existsSync(p)) throw new Error(`${label} does not exist: ${p}`); }
async function assertUniqueDir(dir: string, name: string, kind: string) {
  if ((await listDirs(dir)).some(n => n.toLowerCase() === name.toLowerCase())) throw new Error(`${kind} already exists: ${name}`);
}
function assertName(name: string) { const err = validateName(name); if (err) throw new Error(err); }

async function loadSettings(): Promise<Settings> {
  const text = await ifMissing(fs.readFile(settingsFile(), 'utf8'), '{}');
  try { return JSON.parse(text); }
  catch {
    // Settings only hold the last workspace and recents, so start fresh, but say so and keep the bad file.
    await rename(settingsFile(), `${settingsFile()}.damaged`);
    dialog.showErrorBox('GradingDesk settings were damaged', `Your recent workspaces list was reset. The old file was kept as ${settingsFile()}.damaged. No courses or grades were changed.`);
    return {};
  }
}
async function useWorkspace(p: string) {
  if (!existsSync(p)) throw new Error(`Workspace folder does not exist: ${p}`);
  const s = await loadSettings(), last = (await listDirs(currentRoot)).length ? [currentRoot] : []; // so the one being left can be found again
  currentRoot = p; resetLateHistory();
  await atomicWrite(settingsFile(), JSON.stringify({ ...s, workspace: p, recents: pruneRecents(updateRecents(last.reduce((all, x) => updateRecents(all, x), s.recents ?? []), p), existsSync) }, null, 2));
  return p;
}
async function setDefault(p: string) {
  await fs.mkdir(p, { recursive: true }); await assertWritable(p);
  await atomicWrite(settingsFile(), JSON.stringify({ ...await loadSettings(), home: p }, null, 2)); return p;
}
async function assertWritable(p: string) { try { await fs.access(p, constants.W_OK); } catch { throw new Error(`Workspace folder is not writable: ${p}`); } }

async function readJson(file: string): Promise<any> { // null if there's no such file
  const text = await ifMissing<string | null>(fs.readFile(file, 'utf8'), null); if (text === null) return null;
  try { return JSON.parse(text); } catch (e: any) { throw new Error(`Cannot read ${file}: ${e?.message ?? e}`); }
}
const rulesFile = (course: string) => path.join(courseDir(course), 'gradebook_rules.json');
// Every course has a rules file, and its version says which format all of the course's files are in. Everything that opens a course comes through here,
// so nothing is written to one this version can't read. Later formats get updated here, after a copy of the old files is kept.
async function readRules(course: string): Promise<GradebookRules> {
  const doc = await readJson(rulesFile(course));
  if (typeof doc?.version !== 'string') throw new Error(`${course} can't be opened: it's from before GradingDesk 0.3.0, or its gradebook_rules.json is missing or damaged. Create the course again. Its files are still in ${courseDir(course)}.`);
  const needs = needsRelease(doc.version); if (needs) throw new Error(`${course} needs GradingDesk ${needs} or later, and this is ${app.getVersion()}. Update GradingDesk to open it. Nothing was changed.`);
  try { return rulesFromFile(doc); } catch (e: any) { throw new Error(`Cannot read ${rulesFile(course)}: ${e?.message ?? e}`); }
}
const saveRules = (course: string, rules: GradebookRules) => atomicWrite(rulesFile(course), JSON.stringify(rulesToFile(rules), null, 2));
async function readBook(file: string): Promise<CourseBook | null> { // null if there's no such file
  const text = await ifMissing<string | null>(fs.readFile(file, 'utf8'), null); return text === null ? null : parseBook(text, file);
}
function parseBook(text: string, file: string): CourseBook { // never falls back to an empty book: the next save would erase every grade
  try { return parseCourseGradebook(text); } catch (e: any) { throw new Error(`Cannot read the gradebook ${file}: ${String(e?.message ?? e).replace(/\.?$/, '.')} No changes were made.`); }
}
const keyFile = (dir: string) => path.join(dir, 'key.json');
async function addBoxes(def: Defs[string], dir: string) {
  const doc = await readJson(keyFile(dir)); if (doc === null) return; // nothing drawn yet
  let boxes; try { boxes = validateBoxes(doc); } catch (e: any) { throw new Error(`Cannot read ${keyFile(dir)}: ${e?.message ?? e}`); }
  const extra = Object.keys(boxes).filter(id => !def.questions.some(q => q.id === id));
  if (extra.length) console.warn(`${keyFile(dir)} has boxes for questions that aren't in the gradebook, which decides: ${extra.join(', ')}. They're ignored.`); // left by a save that was interrupted
  def.questions = withBoxes(def.questions, boxes);
}
async function loadBook(course: string): Promise<CourseBook> {
  await readRules(course); // first: it knows whether this version can open the course
  const folders = await listDirs(path.join(courseDir(course), 'assignments')), text = await ifMissing<string | null>(fs.readFile(gbFile(course), 'utf8'), null);
  if (text === null) throw new Error(`The gradebook is missing: ${gbFile(course)}. No changes were made.`);
  const book = parseBook(text, gbFile(course));
  const noColumns = folders.filter(a => !book.order.includes(a)), noFolder = book.order.filter(a => !folders.includes(a));
  if (noColumns.length || noFolder.length) throw new Error(`The gradebook ${gbFile(course)} doesn't match the folders in assignments.${noColumns.length ? ` Not in the gradebook: ${noColumns.join(', ')}.` : ''}${noFolder.length ? ` No folder: ${noFolder.join(', ')}.` : ''} No changes were made.`);
  for (const a of book.order) await addBoxes(book.defs[a], assignmentDir(course, a));
  for (const c of await readClasses(course)) {
    const had = new Set(book.rows.filter(r => r.class === c.name).map(r => r.student_id));
    syncClass(book, c.name, c.entries, linkedTo(course, book, c.name));
    const added = c.entries.map(e => e.student_id).filter(id => !had.has(id)); if (!added.length) continue;
    console.warn(`Gradebook rows were missing in ${course}/${c.name}: ${added.join(', ')}`);
    repaired.set(course, new Set([...(repaired.get(course) ?? []), ...added.map(id => `${c.name}/${id}`)]));
  }
  return markSubmitted(book, await findPdfs(course, book));
}
const repaired = new Map<string, Set<string>>(); // rows added back since the course was last opened, so the teacher can be told
const linkedTo = (course: string, book: CourseBook, className: string) => book.order.filter(a => existsSync(path.join(assignmentDir(course, a), className)));
async function findPdfs(course: string, book: CourseBook): Promise<(className: string, student_id: string, assignment: string) => boolean> {
  const found = new Set<string>(); const ids = new Map<string, ManifestEntry[]>();
  for (const r of book.rows) ids.set(r.class, [...(ids.get(r.class) ?? []), { student_id: r.student_id, name: r.name }]);
  await Promise.all(book.order.flatMap(a => [...ids].map(async ([cls, entries]) => {
    for (const m of matchPdfs(entries, await listDir(path.join(assignmentDir(course, a), cls))).matched) found.add(JSON.stringify([cls, m.entry.student_id, a]));
  })));
  return (cls, id, a) => found.has(JSON.stringify([cls, id, a]));
}
const bookText = async (course: string, book: CourseBook) => serializeCourseGradebook(markSubmitted(book, await findPdfs(course, book)));
const saveBook = async (course: string, book: CourseBook) => atomicWrite(gbFile(course), await bookText(course, book));
const gradedCount = (book: CourseBook, assignment: string, className?: string) => book.rows.filter(r => (className === undefined || r.class === className) && hasPoints(r.segments[assignment])).length;

// Null once saved. Otherwise nothing was saved, and the text is a question for the teacher; saving again with erasePoints is a yes.
async function saveKey(course: string, assignment: string, doc: unknown, opts: { erasePoints?: boolean } = {}): Promise<string | null> {
  const { questions, key } = validateAnswerKey(doc);
  const book = await loadBook(course);
  const lost = pointsLost(book, assignment, questions);
  if (lost.ids.length && !opts.erasePoints) return `Removing ${lost.ids.join(', ')} erases the points on it for ${lost.students} student(s). Points on other questions stay.`;
  applyKey(book, assignment, questions, key);
  await saveBook(course, book); // first: if it's locked, nothing has changed
  await atomicWrite(keyFile(assignmentDir(course, assignment)), JSON.stringify(boxesOf(questions), null, 2)); return null;
}
async function readManifest(course: string, className: string) {
  const text = await ifMissing<string | null>(fs.readFile(manifestFile(course, className), 'utf8'), null);
  if (text === null) return { entries: [] as ManifestEntry[], issues: [{ kind: 'missing', message: `Missing manifest for class ${className}` }] };
  return parseManifest(text);
}
function parseImport(csvText: string) {
  const r = parseManifest(csvText);
  if (r.issues.some(i => i.kind === 'missing-headers')) throw new Error('Manifest requires student_id and name headers.');
  const repeated = [...new Set(r.issues.filter(i => i.kind === 'duplicate-id').map(i => i.student_id))];
  if (repeated.length) throw new Error(`Can't import: the file lists these student IDs more than once: ${repeated.join(', ')}.`);
  return r;
}
async function readClasses(course: string) {
  const names = (await listDir(path.join(courseDir(course), 'manifests'))).filter(f => /\.csv$/i.test(f)).map(f => f.replace(/\.csv$/i, '')).sort();
  const out = []; for (const name of names) out.push({ name, entries: (await readManifest(course, name)).entries });
  return out;
}
// Throws if anyone in `entries` is already in another class of the course.
async function assertOneClassEach(course: string, className: string, entries: ManifestEntry[]) {
  const others = (await readClasses(course)).filter(c => c.name !== className);
  const clashes = others.flatMap(c => sharedIds([c, { name: className, entries }]).map(s => `${s.ids.join(', ')} (already in ${c.name})`));
  if (clashes.length) throw new Error(`Can't add these student IDs to ${className}: ${clashes.join('; ')}. A student can only be in one class per course.`);
}

// Every change reads files, edits, then writes them back, so handlers run one at a time.
let queue: Promise<unknown> = Promise.resolve();
function handle(channel: string, fn: (...args: any[]) => Promise<unknown>) {
  ipcMain.handle(channel, (_e: IpcMainInvokeEvent, ...args: any[]) => {
    const run = queue.then(() => fn(...args)).catch(e => { throw isLocked(e) ? new Error(lockedMessage(e)) : e; });
    queue = run.catch(() => {}); // the caller gets the error from `run`; this only keeps the queue moving
    return run;
  });
}
// Dialog handlers stay out of the queue: an open dialog would block everything else.
let mainWin: BrowserWindow | null = null;
function win(): BrowserWindow { if (!mainWin || mainWin.isDestroyed()) throw new Error('No main window'); return mainWin; }
async function pick(options: OpenDialogOptions): Promise<string | null> {
  return (await pickMany(options))[0] ?? null;
}
async function pickMany(options: OpenDialogOptions): Promise<string[]> {
  const r = await dialog.showOpenDialog(win(), options);
  return r.canceled ? [] : r.filePaths;
}
ipcMain.handle('fs:pick-directory', () => pick({ properties: ['openDirectory'] }));
ipcMain.handle('fs:pick-file', (_e, filters: { name: string; extensions: string[] }[]) => pick({ properties: ['openFile'], filters }));
// Picked PDFs, plus everything directly inside picked folders. Only macOS can offer files and folders in one dialog.
ipcMain.handle('submissions:pick', async (): Promise<PickedFile[]> => {
  const properties: OpenDialogOptions['properties'] = process.platform === 'darwin' ? ['openFile', 'openDirectory', 'multiSelections'] : ['openFile', 'multiSelections'];
  const out: PickedFile[] = [];
  for (const p of await pickMany({ properties, filters: [{ name: 'PDF', extensions: ['pdf'] }] })) {
    if ((await fs.stat(p)).isDirectory()) out.push(...(await listDir(p)).map(name => ({ path: path.join(p, name), name })));
    else out.push({ path: p, name: path.basename(p) });
  }
  return out;
});
// A course has one gradebook and one rules file. Either is enough to be listed, so that one that lost the other can say so.
const isCourse = (dir: string) => ['gradebook.csv', 'gradebook_rules.json'].some(f => existsSync(path.join(dir, f)));
const coursesIn = async (dir: string) => (await listDirs(dir)).filter(n => !n.startsWith('.') && isCourse(path.join(dir, n))).sort();
// Any folder can be a workspace, but one with folders that aren't courses, or just files, may have been picked by mistake.
async function pickWorkspace(properties: OpenDialogOptions['properties']): Promise<string | null> {
  const p = await pick({ properties }); if (!p) return null;
  const ask = async (message: string, detail: string, yes: string) => (await dialog.showMessageBox(win(), { type: 'warning', buttons: [yes, 'Cancel'], defaultId: 1, cancelId: 1, message, detail })).response === 0;
  if (isCourse(p)) return await ask(`${path.basename(p)} is a course, not a workspace.`, `A workspace is the folder your courses are in. For this one, that's ${path.dirname(p)}.`, `Open ${path.basename(path.dirname(p))}`) ? path.dirname(p) : null;
  const courses = await coursesIn(p), others = (await listDirs(p)).filter(n => !n.startsWith('.') && !courses.includes(n)).sort(), files = (await listDir(p)).some(n => !n.startsWith('.'));
  const some = others.length > 5 ? `${others.slice(0, 5).join(', ')} and ${others.length - 5} more` : others.join(', ');
  const why = others.length ? `${path.basename(p)} contains folders that aren't courses: ${some}.` : files && !courses.length ? `${path.basename(p)} contains files but no courses.` : '';
  if (why && !await ask('Are you sure you want to use this as a GradingDesk workspace?', `${why} GradingDesk won't change them, and new courses will be added next to them.`, 'Use as workspace')) return null;
  return p;
}
ipcMain.handle('workspace:open', async () => { const p = await pickWorkspace(['openDirectory']); return p && useWorkspace(p); });
async function pickNewWorkspace(): Promise<string | null> { const p = await pickWorkspace(['openDirectory', 'createDirectory']); if (p) await assertWritable(p); return p; }
ipcMain.handle('workspace:new', async () => { const p = await pickNewWorkspace(); return p && useWorkspace(p); });
ipcMain.handle('workspace:pick-default', async () => { const p = await pickNewWorkspace(); return p && setDefault(p); });

handle('workspace:current', async () => {
  const { home, workspace, recents = [] } = await loadSettings();
  return { path: root(), default: home ?? suggestedRoot(), chosen: !!home, first: !home && !workspace && !(await listDirs(hiddenRoot())).length, recents: pruneRecents(recents, existsSync).filter(r => r !== home) }; // the default has its own button
});
handle('workspace:recent', useWorkspace);
ipcMain.handle('workspace:show', async () => { const err = await shell.openPath(root()); if (err) throw new Error(err); });
handle('workspace:use-default', async () => useWorkspace(await setDefault((await loadSettings()).home ?? suggestedRoot())));

// Courses
handle('course:list', () => coursesIn(root()));
handle('course:create', async (name: string, rules: GradebookRules) => {
  assertName(name); await assertUniqueDir(root(), name, 'Course'); validateRules(rules); // before making any folders
  await fs.mkdir(path.join(courseDir(name), 'manifests'), { recursive: true }); await fs.mkdir(path.join(courseDir(name), 'assignments'), { recursive: true });
  await saveRules(name, rules); await saveBook(name, emptyBook());
});
handle('course:rules', readRules);
handle('course:set-rules', async (course: string, rules: GradebookRules) => { // student choices and due dates aren't part of the dialog, so they stay as they are
  await assertDir(courseDir(course), 'Course');
  const onDisk = await listDirs(path.join(courseDir(course), 'assignments')), missing = onDisk.filter(a => !rules.assignments[a]), old = await readRules(course), { students } = old;
  if (missing.length) throw new Error(`Pick a section for ${missing.join(', ')}.`);
  const assignments = Object.fromEntries(Object.entries(rules.assignments).map(([a, r]) => [a, old.assignments[a]?.due ? { ...r, due: old.assignments[a].due } : r]));
  await saveRules(course, { ...rules, assignments, ...(students && { students }) });
});
handle('course:rename', async (course: string, newName: string) => {
  assertName(newName); await assertUniqueDir(root(), newName, 'Course');
  await rename(courseDir(course), courseDir(newName)); resetLateHistory(course);
});
handle('course:delete', async (course: string) => {
  const dest = trashPath(root(), course, new Date().toISOString());
  await fs.mkdir(path.dirname(dest), { recursive: true }); await rename(courseDir(course), dest); resetLateHistory(course);
});

// Assignments
handle('assignment:list', async (course: string) => (await listDirs(path.join(courseDir(course), 'assignments'))).sort());
handle('assignment:create', async (course: string, name: string, section?: string) => {
  assertName(name); await assertDir(courseDir(course), 'Course');
  await assertUniqueDir(path.join(courseDir(course), 'assignments'), name, 'Assignment');
  const book = await loadBook(course); // before mkdir: a folder without gradebook columns breaks every later load
  const old = await readRules(course), rules = withAssignment(old, name, section, sharedByAll(old));
  addAssignment(book, name, [], { maxPoints: {} });
  await fs.mkdir(assignmentDir(course, name), { recursive: true });
  try { await saveBook(course, book); } catch (e) { await fs.rmdir(assignmentDir(course, name)); throw e; }
  await saveRules(course, rules); resetLateHistory(course);
});
handle('assignment:read', async (course: string, assignment: string) => {
  const base = assignmentDir(course, assignment); await assertDir(base, 'Assignment');
  const book = await loadBook(course); const def = book.defs[assignment];
  return { questions: def.questions, key: def.key, hasKeyPdf: existsSync(path.join(base, 'key.pdf')) };
});
handle('assignment:rename', async (course: string, assignment: string, newName: string) => {
  assertName(newName); await assertUniqueDir(path.join(courseDir(course), 'assignments'), newName, 'Assignment');
  const book = renameAssignment(await loadBook(course), assignment, newName), rules = await readRules(course);
  await rename(assignmentDir(course, assignment), assignmentDir(course, newName));
  try {
    await saveRules(course, renameInRules(rules, assignment, newName));
    await saveBook(course, book);
  } catch (e) { await rename(assignmentDir(course, newName), assignmentDir(course, assignment)); await saveRules(course, rules); throw e; }
  resetLateHistory(course);
});
handle('assignment:delete', async (course: string, assignment: string) => {
  const { book, segment } = removeAssignment(await loadBook(course), assignment), rules = await readRules(course);
  const dest = trashPath(root(), assignment, new Date().toISOString());
  await atomicWrite(path.join(dest, 'gradebook-segment.json'), JSON.stringify({ course, assignment, segment, rule: rules.assignments[assignment], choices: pickChoices(rules, (_id, a) => a === assignment) }, null, 2));
  await rename(assignmentDir(course, assignment), path.join(dest, 'folder'));
  await saveBook(course, book); await saveRules(course, withoutAssignment(rules, assignment)); resetLateHistory(course);
});
handle('assignment:linked', async (course: string, assignment: string) => {
  // gradedCount: students with any points, i.e. what unlinking would lose. done/total: students fully graded, out of those given the assignment.
  // toMark: students who haven't turned it in and aren't marked late.
  const book = await loadBook(course), rules = await readRules(course); const questions = book.defs[assignment]?.questions ?? []; const out = [];
  for (const name of (await listDirs(assignmentDir(course, assignment))).sort()) {
    if (!existsSync(manifestFile(course, name))) continue;
    const { entries } = await readManifest(course, name);
    const segs = new Map(book.rows.filter(r => r.class === name).map(r => [r.student_id, r.segments[assignment]]));
    const given = entries.filter(e => segs.get(e.student_id)?.present), theirs = given.map(e => segs.get(e.student_id)!);
    const done = questions.length ? given.filter(e => !segs.get(e.student_id)?.recheck.length && gradedQuestions(segs.get(e.student_id), questions) === questions.length).length : 0;
    out.push({ name, gradedCount: gradedCount(book, assignment, name), done, total: given.length, toMark: theirs.filter(s => isMissing(s) && !s.late).length, late: theirs.filter(s => s.late).length, recheck: [...segs.values()].filter(s => s?.recheck.length).map(s => s.recheck), due: rules.assignments[assignment]?.due?.[name] ?? null });
  }
  return out;
});
handle('due:set', async (course: string, assignment: string, className: string, date: string | null) => {
  await assertDir(path.join(assignmentDir(course, assignment), className), 'Linked class folder');
  await saveRules(course, setDue(await readRules(course), assignment, className, date));
});
handle('assignment:link', async (course: string, assignment: string, className: string) => {
  await assertDir(manifestFile(course, className), `Class list for ${className}`);
  await assertDir(assignmentDir(course, assignment), 'Assignment');
  const book = linkClass(await loadBook(course), assignment, className, (await readManifest(course, className)).entries);
  await fs.mkdir(path.join(assignmentDir(course, assignment), className), { recursive: true });
  await saveBook(course, book); resetLateHistory(course);
});
handle('assignment:unlink', async (course: string, assignment: string, className: string) => {
  const book = await loadBook(course), rules = await readRules(course), gone = new Set(book.rows.filter(r => r.class === className).map(r => r.student_id)), theirs = (id: string, a: string) => a === assignment && gone.has(id), choices = pickChoices(rules, theirs), due = rules.assignments[assignment]?.due?.[className] ?? null;
  const grades = book.rows.filter(r => r.class === className && hasPoints(r.segments[assignment])).map(r => ({ student_id: r.student_id, name: r.name, ...r.segments[assignment] }));
  for (const r of book.rows) if (r.class === className) delete r.segments[assignment];
  const dir = path.join(assignmentDir(course, assignment), className);
  const dest = trashPath(root(), `${assignment}-${className}`, new Date().toISOString());
  if (grades.length || Object.keys(choices).length || due) await atomicWrite(path.join(dest, 'removed-grades.json'), JSON.stringify({ course, assignment, className, grades, choices, due }, null, 2));
  if (existsSync(dir)) { await fs.mkdir(dest, { recursive: true }); await rename(dir, path.join(dest, 'pdfs')); }
  await saveBook(course, book); await saveRules(course, withoutChoices(setDue(rules, assignment, className, null), theirs)); resetLateHistory(course);
});

// Key: key.pdf, the boxes in key.json, and the questions and max points in the gradebook
handle('key:save', (course: string, assignment: string, doc: AnswerKey, opts?: { erasePoints?: boolean }) => saveKey(course, assignment, doc, opts));
async function replaceKeyPdf(src: string, course: string, assignment: string) {
  const dest = path.join(assignmentDir(course, assignment), 'key.pdf'), old = await ifMissing<Buffer | null>(fs.readFile(dest), null);
  if (old?.equals(await fs.readFile(src))) return;
  if (old) { const book = await loadBook(course); if (flagGraded(book, assignment)) await saveBook(course, book); } // first, so a failed copy can't leave grades unflagged
  await atomicCopy(src, dest);
}
handle('key:upload-pdf', async (src: string, course: string, assignment: string) => {
  await assertDir(assignmentDir(course, assignment), 'Assignment'); await replaceKeyPdf(src, course, assignment);
});
// An exported key is a plain folder holding key.pdf and a key.json that has the questions and max points too.
ipcMain.handle('key:export', async (_e, course: string, assignment: string) => {
  const files = ['key.pdf', 'key.json'], pdf = path.join(assignmentDir(course, assignment), 'key.pdf'), { questions, key } = (await loadBook(course)).defs[assignment];
  if (!existsSync(pdf)) throw new Error('Cannot export: missing key.pdf');
  const { canceled, filePath: dest } = await dialog.showSaveDialog(win(), { title: 'Export key', defaultPath: `${assignment} key`, buttonLabel: 'Export' });
  if (canceled || !dest) return null;
  if (!path.relative(root(), dest).startsWith('..') && !path.isAbsolute(path.relative(root(), dest))) throw new Error('Export the key to a folder outside the workspace. To reuse it in another assignment here, use Import key there.'); // could overwrite another assignment's key behind the gradebook's back
  if (files.some(f => existsSync(path.join(dest, f)))) {
    const c = await dialog.showMessageBox(win(), { type: 'warning', buttons: ['Cancel', 'Replace'], defaultId: 0, cancelId: 0, message: `Replace the key already in ${dest}?` });
    if (c.response !== 1) return null;
  }
  await atomicCopy(pdf, path.join(dest, 'key.pdf')); await atomicWrite(path.join(dest, 'key.json'), JSON.stringify({ questions, maxPoints: key.maxPoints } satisfies AnswerKey, null, 2));
  return dest;
});
// An assignment's own folder works too: its questions and points then come from the gradebook of its course.
async function readKeyFolder(dir: string): Promise<AnswerKey> {
  const doc = await readJson(keyFile(dir)); if (!doc || !existsSync(path.join(dir, 'key.pdf'))) throw new Error(`No key found in ${dir}. Pick a folder that contains key.pdf and key.json.`);
  try {
    if (!('boxes' in doc)) { const { questions, key } = validateAnswerKey(doc); return { questions, maxPoints: key.maxPoints }; }
    const def = (await readBook(path.join(dir, '../../gradebook.csv')))?.defs[path.basename(dir)]; if (!def) throw new Error('it has no max points. Use Export key to copy a key somewhere else.');
    return { questions: withBoxes(def.questions, validateBoxes(doc)), maxPoints: def.key.maxPoints };
  } catch (e: any) { throw new Error(`Cannot use the key in ${dir}: ${e?.message ?? e}`); }
}
handle('key:import', async (course: string, assignment: string, dir: string, opts?: { erasePoints?: boolean }) => {
  const warning = await saveKey(course, assignment, await readKeyFolder(dir), opts); if (warning) return warning;
  await replaceKeyPdf(path.join(dir, 'key.pdf'), course, assignment); return null;
});

// Classes
handle('class:list', async (course: string) => (await listDir(path.join(courseDir(course), 'manifests'))).filter(f => /\.csv$/i.test(f)).map(f => f.replace(/\.csv$/i, '')).sort());
handle('class:create', async (course: string, name: string, csvText?: string) => { // csvText: its students, if there's a list already
  assertName(name); await assertDir(courseDir(course), 'Course');
  if ((await listDir(path.join(courseDir(course), 'manifests'))).some(f => f.replace(/\.csv$/i, '').toLowerCase() === name.toLowerCase())) throw new Error(`Class already exists: ${name}`);
  const entries = csvText === undefined ? [] : parseImport(csvText).entries, book = await loadBook(course);
  if (entries.length) {
    await assertOneClassEach(course, name, entries);
    await saveBook(course, applyManifestReplace(book, name, [], entries, linkedTo(course, book, name)).book); // before the list, like manifest:replace
  }
  await atomicWrite(manifestFile(course, name), manifestToCsv(entries)); resetLateHistory(course);
});
handle('class:rename', async (course: string, oldName: string, newName: string) => {
  assertName(newName);
  const book = await loadBook(course), rules = await readRules(course), newRules = renameClassInRules(rules, oldName, newName);
  const targets = classRenameTargets(await listDirs(path.join(courseDir(course), 'assignments')), oldName, newName);
  const collisions = findCollisions(targets, new Set(targets.map(t => t.to).filter(to => existsSync(path.join(courseDir(course), to)))));
  if (collisions.length) throw new Error(`Rename target already exists: ${collisions[0]}`);
  for (const t of targets) { const from = path.join(courseDir(course), t.from); if (existsSync(from)) await rename(from, path.join(courseDir(course), t.to)); }
  for (const r of book.rows) if (r.class === oldName) r.class = newName;
  await saveBook(course, book); if (newRules !== rules) await saveRules(course, newRules); resetLateHistory(course);
});
handle('class:delete', async (course: string, className: string) => {
  const { book, rows } = extractClassRows(await loadBook(course), className), rules = await readRules(course), gone = new Set(rows.map(r => r.student_id)), theirs = (id: string) => gone.has(id);
  const dest = trashPath(root(), className, new Date().toISOString());
  await atomicWrite(path.join(dest, 'gradebook-rows.json'), JSON.stringify({ course, className, rows, choices: pickChoices(rules, theirs), due: pickDue(rules, className) }, null, 2));
  if (existsSync(manifestFile(course, className))) await rename(manifestFile(course, className), path.join(dest, 'manifest.csv'));
  for (const a of await listDirs(path.join(courseDir(course), 'assignments'))) {
    const folder = path.join(assignmentDir(course, a), className);
    if (existsSync(folder)) await rename(folder, path.join(dest, a));
  }
  await saveBook(course, book); await saveRules(course, withoutChoices(withoutDue(rules, className), theirs)); resetLateHistory(course);
});
handle('manifest:read', readManifest);
handle('course:shared-ids', async (course: string) => sharedIds(await readClasses(course))); // from before imports were checked, or files edited by hand
handle('manifest:preview', async (course: string, className: string, csvText: string) => {
  const { entries, issues } = parseImport(csvText); await assertOneClassEach(course, className, entries);
  const { added, removed, renamed } = applyManifestReplace(await loadBook(course), className, (await readManifest(course, className)).entries, entries);
  return { added, removed, renamed, issues };
});
handle('manifest:replace', async (course: string, className: string, csvText: string) => {
  const { entries } = parseImport(csvText); await assertOneClassEach(course, className, entries);
  const old = await loadBook(course), { book } = applyManifestReplace(old, className, (await readManifest(course, className)).entries, entries, linkedTo(course, old, className));
  await saveBook(course, book); // first: it's the one likely to be open in Excel, and then nothing has changed
  await atomicWrite(manifestFile(course, className), manifestToCsv(entries)); resetLateHistory(course);
});
handle('fs:read-text', (file: string) => fs.readFile(file, 'utf8'));

// Grades
// Brings the file up to date with PDFs added or removed outside the app.
handle('gradebook:refresh', async (course: string) => {
  const book = await loadBook(course), text = await bookText(course, book);
  if (text !== await ifMissing(fs.readFile(gbFile(course), 'utf8'), '')) await atomicWrite(gbFile(course), text);
  const back = [...(repaired.get(course) ?? [])]; repaired.delete(course); return back;
});
handle('gradebook:read', async (course: string) => {
  const book = await loadBook(course); return buildGradebook(book, await readRules(course), await readClasses(course));
});
handle('course:set-section', async (course: string, assignment: string, section: string) => {
  const rules = await readRules(course);
  await assertDir(assignmentDir(course, assignment), 'Assignment'); await saveRules(course, withAssignment(rules, assignment, section, rules.assignments[assignment]));
});
handle('course:set-curve', async (course: string, assignment: string | null, curve: Curve | null) => {
  await saveRules(course, setCurve(await readRules(course), assignment, curve));
});
// What the teacher decided about one student's assignment. choice: null means the grade is worked out as usual.
handle('score:set', async (course: string, assignment: string, className: string, student_id: string, late: boolean, choice: Choice | null) => {
  const book = await loadBook(course), was = book.rows.find(r => r.class === className && r.student_id === student_id)?.segments[assignment]?.late, rules = await readRules(course), old = rules.students?.[student_id]?.[assignment] ?? null;
  const newRules = JSON.stringify(old) === JSON.stringify(choice) ? null : setChoice(rules, student_id, assignment, choice); // checks it before anything is saved
  if (was !== late) {
    const entry = trackLate(book, { course, assignment, className, label: `Late flag for ${className}/${student_id}` }, () => { setLate(book, assignment, className, student_id, late); });
    await saveBook(course, book); rememberLate(entry); // only the late flag is undoable; a score choice is left alone
  }
  if (newRules) await saveRules(course, newRules);
});
handle('late:set', async (course: string, assignment: string, className: string, student_id: string, late: boolean) => {
  const book = await loadBook(course), entry = trackLate(book, { course, assignment, className, label: `Late flag for ${className}/${student_id}` }, () => { setLate(book, assignment, className, student_id, late); });
  await saveBook(course, book); rememberLate(entry);
});
handle('late:mark-missing', async (course: string, assignment: string, className: string) => {
  const book = await loadBook(course), entry = trackLate(book, { course, assignment, className, label: `Mark missing in ${className} as late` }, () => { markMissingLate(book, assignment, className); });
  await saveBook(course, book); rememberLate(entry);
});
handle('late:clear', async (course: string, assignment: string, className: string) => {
  const book = await loadBook(course), entry = trackLate(book, { course, assignment, className, label: `Clear late tags in ${className}` }, () => { clearLate(book, assignment, className); });
  await saveBook(course, book); rememberLate(entry);
});
async function moveLateHistory(course: string, direction: 'undo' | 'redo') {
  const from = direction === 'undo' ? latePast : lateFuture; let index = -1;
  for (let i = from.length - 1; i >= 0; i--) if (from[i].root === root() && from[i].course === course) { index = i; break; }
  if (index < 0) return null;
  const entry = from[index], book = await loadBook(course);
  applyLateEntry(book, entry, direction); await saveBook(course, book); // stacks move only after the save succeeds
  from.splice(index, 1); (direction === 'undo' ? lateFuture : latePast).push(entry);
  return { message: `${direction === 'undo' ? 'Undid' : 'Redid'}: ${entry.label}`, course, assignment: entry.assignment, className: entry.className,
    changes: entry.changes.map(c => ({ student_id: c.student_id, late: direction === 'undo' ? c.before : c.after })) };
}
handle('late:undo', (course: string) => moveLateHistory(course, 'undo'));
handle('late:redo', (course: string) => moveLateHistory(course, 'redo'));
handle('grade:list', async (course: string, assignment: string, className: string) => {
  const out: Record<string, Segment> = {};
  for (const r of (await loadBook(course)).rows) if (r.class === className && r.segments[assignment]) out[r.student_id] = r.segments[assignment];
  return out;
});
handle('grade:save', async (course: string, assignment: string, className: string, student_id: string, points: Record<string, string>, marks?: unknown, confirmed?: string) => {
  const book = await loadBook(course); const def = book.defs[assignment];
  if (!def?.questions.length || questionsWithoutBox(def.questions).length) throw new Error('Draw the question boxes before grading.');
  upsertGrade(book, className, student_id, assignment, points, def.questions, def.key, { confirmed });
  if (marks !== undefined) await atomicWrite(marksFile(course, assignment, className, student_id), JSON.stringify({ strokes: validateMarks({ strokes: marks }) }));
  await saveBook(course, book);
});

handle('recheck:confirm-all', async (course: string, assignment: string) => saveBook(course, confirmAllRechecks(await loadBook(course), assignment)));

// Student submissions
async function submissionFile(course: string, assignment: string, className: string, student_id: string): Promise<string | null> {
  const dir = path.join(assignmentDir(course, assignment), className);
  const file = matchPdfs([{ student_id, name: '' }], await listDir(dir)).matched[0]?.file;
  return file ? path.join(dir, file) : null;
}
handle('submissions:plan', async (course: string, assignment: string, files: PickedFile[]) => {
  const linked = new Set(await listDirs(assignmentDir(course, assignment)));
  const classes = (await readClasses(course)).map(c => ({ ...c, linked: linked.has(c.name) }));
  const { matches, skipped } = planSubmissions(files, classes);
  const book = await loadBook(course); const out = [];
  for (const m of matches) {
    const old = await submissionFile(course, assignment, m.className, m.student_id);
    if (old && path.resolve(old) === path.resolve(m.path)) { skipped.push(`${path.basename(m.path)}: already uploaded`); continue; }
    out.push({ ...m, replaces: !!old, graded: hasPoints(book.rows.find(r => r.class === m.className && r.student_id === m.student_id)?.segments[assignment]) });
  }
  return { matches: out, skipped };
});
// Unsaved points and pen marks. The page keeps `unsaved` current, because closing can't wait for it to answer.
let unsaved: { student: string; what: string } | null = null, leaving: 'reload' | 'close' | 'quit' = 'reload';
const askToSave = (student: string, what: string) => ({ type: 'question' as const, buttons: ['Save changes', 'Discard', 'Cancel'], defaultId: 0, cancelId: 2, message: `Save changes for ${student}?`, detail: `Not saved yet: ${what}.` });
ipcMain.handle('unsaved:set', (_e, now: typeof unsaved) => { unsaved = now; });
ipcMain.handle('unsaved:ask', async (_e, student: string, what: string) => (['save', 'discard', 'cancel'] as const)[(await dialog.showMessageBox(win(), askToSave(student, what))).response]);
ipcMain.handle('unsaved:leave', (_e, how: typeof leaving) => { if (how === 'quit') app.quit(); else if (how === 'close') win().close(); else win().webContents.reload(); }); // saved, so carry on with what the user was doing
app.on('before-quit', () => { leaving = 'quit'; });
ipcMain.handle('submissions:ask-replace', async (_e, ids: string[], graded: number, fresh: number) => {
  const choices = [...(fresh ? [['new', `Add ${fresh} new only`]] : []), ['replace', fresh ? 'Replace and add all' : 'Replace'], ['cancel', 'Cancel']];
  const { response } = await dialog.showMessageBox(win(), {
    type: 'question', buttons: choices.map(c => c[1]), defaultId: fresh ? 0 : 1, cancelId: choices.length - 1, message: `${ids.length} student(s) already have a PDF: ${ids.join(', ')}`,
    detail: `Replacing moves the old PDFs to the trash.${graded ? ` ${graded} already graded: their points stay, marked Recheck.` : ''}`,
  });
  return choices[response][0];
});
handle('submissions:import', async (course: string, assignment: string, subs: Submission[]) => {
  const book = await loadBook(course);
  const trash = trashPath(root(), `${assignment}-replaced`, new Date().toISOString());
  try {
    for (const s of subs) {
      assertName(s.student_id); const dir = path.join(assignmentDir(course, assignment), s.className); await assertDir(dir, 'Linked class folder');
      const old = await submissionFile(course, assignment, s.className, s.student_id);
      if (old) {
        await fs.mkdir(path.join(trash, s.className), { recursive: true }); await rename(old, path.join(trash, s.className, path.basename(old)));
        // Marks belong to the old pages, so they go with them.
        for (const f of [marksFile(course, assignment, s.className, s.student_id), markedFile(course, assignment, s.className, s.student_id)]) if (existsSync(f)) await rename(f, path.join(trash, s.className, `${path.basename(f, path.extname(f))}${f.endsWith('.json') ? '-marks' : ''}${path.extname(f)}`));
        const seg = book.rows.find(r => r.class === s.className && r.student_id === s.student_id)?.segments[assignment];
        if (seg) recheckAll(seg, book.defs[assignment].questions); // graded from the old PDF
      }
      await atomicCopy(s.path, path.join(dir, `${s.student_id}.pdf`));
    }
  } finally { await saveBook(course, book); } // even if a later copy fails: keeps the flags, and says who has turned it in
});

// Saved page alignments, in <class>/alignment/<student>.json. Only valid for the exact PDFs they were made from.
const alignmentFile = (course: string, assignment: string, className: string, file: string) => path.join(assignmentDir(course, assignment), className, 'alignment', `${file.replace(/\.pdf$/i, '')}.json`);
async function alignmentStamp(course: string, assignment: string, className: string, file: string, version: number): Promise<string> {
  const base = assignmentDir(course, assignment); const stamps = [String(version)];
  for (const f of [path.join(base, 'key.pdf'), path.join(base, className, file)]) { const s = await fs.stat(f); stamps.push(`${s.size}-${s.mtimeMs}`); }
  return stamps.join('/');
}
async function readAlignment(course: string, assignment: string, className: string, file: string, version: number): Promise<{ stamp: string; fits: (PageFit | null)[] | null }> {
  const stamp = await alignmentStamp(course, assignment, className, file, version);
  const text = await ifMissing<string | null>(fs.readFile(alignmentFile(course, assignment, className, file), 'utf8'), null);
  if (text === null) return { stamp, fits: null };
  try { const saved = JSON.parse(text); return { stamp, fits: saved.stamp === stamp && Array.isArray(saved.fits) ? saved.fits : null }; }
  catch (e) { console.warn(`Damaged alignment for ${className}/${file}; it will be worked out again.`, e); return { stamp, fits: null }; }
}
handle('align:read', readAlignment);
handle('align:save', async (course: string, assignment: string, className: string, file: string, stamp: string, fits: unknown[]) => {
  if (stamp !== await alignmentStamp(course, assignment, className, file, Number(stamp.split('/')[0]))) return; // a PDF was replaced meanwhile, so this no longer applies
  await atomicWrite(alignmentFile(course, assignment, className, file), JSON.stringify({ stamp, fits }));
});

// Pen marks, and the marked PDFs handed back to students
const marksFile = (course: string, assignment: string, className: string, student_id: string) => path.join(assignmentDir(course, assignment), className, 'marks', `${student_id}.json`);
const markedDir = (course: string, assignment: string, className: string) => path.join(assignmentDir(course, assignment), className, 'marked');
const markedFile = (course: string, assignment: string, className: string, student_id: string) => path.join(markedDir(course, assignment, className), `${student_id}_marked.pdf`);
async function readMarks(course: string, assignment: string, className: string, student_id: string): Promise<Stroke[]> {
  const file = marksFile(course, assignment, className, student_id); const text = await ifMissing<string | null>(fs.readFile(file, 'utf8'), null);
  if (text === null) return [];
  try { return validateMarks(JSON.parse(text)); } catch (e: any) { throw new Error(`Cannot read ${file}: ${e?.message ?? e}`); }
}
handle('marks:read', readMarks);
// What a marked PDF was made from, so it's rewritten when the points, key, marks or scan change, and only then.
const madeFile = (course: string, assignment: string, className: string) => path.join(markedDir(course, assignment, className), '.made.json');
async function markedState(course: string, assignment: string, className: string) {
  const book = await loadBook(course), def = book.defs[assignment], keyDone = def.questions.length > 0 && !questionsWithoutBox(def.questions).length && !questionsWithoutPoints(def.questions, def.key.maxPoints).length;
  let made: Record<string, string> = {}; const text = await ifMissing(fs.readFile(madeFile(course, assignment, className), 'utf8'), '{}');
  try { made = JSON.parse(text); } catch (e) { console.warn('The list of finished marked PDFs was damaged; they will all be rewritten.', e); }
  return { def, made, finished: keyDone ? book.rows.filter(r => r.class === className && !r.segments[assignment]?.recheck.length && gradedQuestions(r.segments[assignment], def.questions) === def.questions.length) : [] };
}
async function markedInput(course: string, assignment: string, className: string, student_id: string, def: Defs[string], points: Record<string, string>) {
  const file = await submissionFile(course, assignment, className, student_id); if (!file) return null;
  const { fits, stamp } = await readAlignment(course, assignment, className, path.basename(file), ALIGN_VERSION), strokes = await readMarks(course, assignment, className, student_id);
  return { file, input: { questions: def.questions, key: def.key, points, fits: fits ?? [], strokes }, id: createHash('sha256').update(JSON.stringify([stamp, !!fits, def, points, strokes])).digest('hex') };
}
// Students whose marked PDF is missing or out of date.
handle('marked:pending', async (course: string, assignment: string, className: string) => {
  const { def, made, finished } = await markedState(course, assignment, className); const out: string[] = [];
  for (const r of finished) { const m = await markedInput(course, assignment, className, r.student_id, def, r.segments[assignment].points); if (m && (made[r.student_id] !== m.id || !existsSync(markedFile(course, assignment, className, r.student_id)))) out.push(r.student_id); }
  // Someone no longer fully graded shouldn't have a final-looking PDF lying around.
  const done = new Set(finished.map(r => r.student_id));
  for (const id of Object.keys(made)) if (!done.has(id)) { await fs.rm(markedFile(course, assignment, className, id), { force: true }); delete made[id]; await atomicWrite(madeFile(course, assignment, className), JSON.stringify(made)); }
  return out;
});
handle('marked:write', async (course: string, assignment: string, className: string, student_id: string) => {
  const { def, made, finished } = await markedState(course, assignment, className); const row = finished.find(r => r.student_id === student_id); if (!row) return;
  const m = await markedInput(course, assignment, className, student_id, def, row.segments[assignment].points); if (!m) return;
  let pdf: Uint8Array; try { pdf = await buildMarkedPdf(await fs.readFile(m.file), m.input); } catch (e: any) { throw new Error(`Couldn't make the marked PDF for ${student_id}: ${e?.message ?? e}`); }
  await atomicWrite(markedFile(course, assignment, className, student_id), pdf);
  await atomicWrite(madeFile(course, assignment, className), JSON.stringify({ ...made, [student_id]: m.id }));
});
handle('marked:count', async (course: string, assignment: string, className: string) => (await listDir(markedDir(course, assignment, className))).filter(f => /_marked\.pdf$/i.test(f)).length);
handle('marked:open', async (course: string, assignment: string, className: string) => { const err = await shell.openPath(markedDir(course, assignment, className)); if (err) throw new Error(err); });

// PDFs. className '' reads from the assignment folder itself (key.pdf).
handle('pdf:list', (course: string, assignment: string, className: string) => listDir(path.join(assignmentDir(course, assignment), className)));
handle('pdf:read', (course: string, assignment: string, className: string, file: string) => fs.readFile(path.join(assignmentDir(course, assignment), className, file)));
handle('pdf:read-file', (file: string) => fs.readFile(file));

// Trash (no UI yet)
handle('trash:list', async () => (await listDirs(path.join(root(), '.trash'))).sort());
handle('trash:restore', async (entry: string) => {
  const src = path.join(root(), '.trash', entry);
  await assertDir(src, 'Trash entry');
  const segFile = path.join(src, 'gradebook-segment.json');
  if (existsSync(segFile)) {
    const meta = JSON.parse(await fs.readFile(segFile, 'utf8')); const dest = assignmentDir(meta.course, meta.assignment);
    if (existsSync(dest)) throw new Error(`Restore collision: assignment already exists: ${meta.assignment}`);
    const book = await loadBook(meta.course);
    restoreAssignment(book, meta.segment);
    await rename(path.join(src, 'folder'), dest); await saveBook(meta.course, book);
    const rules = await readRules(meta.course); // if its section is gone, the course asks for one
    if (rules.sections.length === 1 || rules.sections.some(s => s.name === meta.rule?.section)) await saveRules(meta.course, withChoices(withAssignment(rules, meta.assignment, meta.rule?.section, meta.rule), meta.choices));
    await fs.rm(src, { recursive: true }); resetLateHistory(meta.course); return meta.assignment;
  }
  const rowsFile = path.join(src, 'gradebook-rows.json');
  if (existsSync(rowsFile)) {
    const meta = JSON.parse(await fs.readFile(rowsFile, 'utf8')); const manifest = manifestFile(meta.course, meta.className);
    if (existsSync(manifest)) throw new Error(`Restore collision: class already exists: ${meta.className}`);
    if (existsSync(path.join(src, 'manifest.csv'))) await assertOneClassEach(meta.course, meta.className, parseManifest(await fs.readFile(path.join(src, 'manifest.csv'), 'utf8')).entries);
    const book = restoreClassRows(await loadBook(meta.course), meta.rows);
    const folders = (await listDirs(src)).map(a => ({ from: path.join(src, a), to: path.join(assignmentDir(meta.course, a), meta.className), assignment: a }));
    for (const f of folders) await assertDir(assignmentDir(meta.course, f.assignment), `Cannot restore class: assignment '${f.assignment}'`); // recreating it would add a folder with no gradebook columns
    for (const f of folders) await rename(f.from, f.to);
    if (existsSync(path.join(src, 'manifest.csv'))) await rename(path.join(src, 'manifest.csv'), manifest);
    await saveBook(meta.course, book); await saveRules(meta.course, withChoices(withDue(await readRules(meta.course), meta.className, meta.due ?? {}), meta.choices));
    await fs.rm(src, { recursive: true }); resetLateHistory(meta.course); return meta.className;
  }
  if (!existsSync(path.join(src, 'manifests'))) throw new Error(`${entry} can't be restored automatically. Copy its files back by hand from ${src}.`);
  const name = entry.replace(/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-/, '');
  await assertUniqueDir(root(), name, 'Course');
  await rename(src, courseDir(name)); return name;
});

// Window size and position, kept apart from settings.json so the two never overwrite each other.
// Only cosmetic, so a problem here is logged and the default size is used.
const windowFile = () => path.join(app.getPath('userData'), 'window.json');
function loadWindowState(): WindowState | null {
  if (!existsSync(windowFile())) return null;
  try { return usableWindowState(JSON.parse(readFileSync(windowFile(), 'utf8')), screen.getAllDisplays().map(d => d.workArea)); }
  catch (e) { console.warn('Saved window size was unreadable; using the default.', e); return null; }
}
function rememberWindow(w: BrowserWindow) {
  let timer: NodeJS.Timeout;
  const save = () => {
    clearTimeout(timer); if (w.isDestroyed()) return;
    const tmp = `${windowFile()}.tmp`; // then renamed, so being stopped halfway (Ctrl+C) can't leave half a file
    try { writeFileSync(tmp, JSON.stringify({ bounds: w.getNormalBounds(), maximized: w.isMaximized() } satisfies WindowState)); renameSync(tmp, windowFile()); }
    catch (e) { console.warn('Could not save the window size.', e); }
  };
  const soon = () => { clearTimeout(timer); timer = setTimeout(save, 500); }; // also saves without a clean quit
  w.on('resize', soon); w.on('move', soon); w.on('close', save);
}
const iconFile = () => path.join(__dirname, '../../../build/icon.png'); // installers get theirs from the same file, through electron-builder
function createWindow() {
  const state = loadWindowState();
  const w = new BrowserWindow({ width: 1280, height: 860, ...state?.bounds, minWidth: 900, minHeight: 400, icon: iconFile(), webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false } });
  mainWin = w;
  if (state?.maximized) w.maximize();
  rememberWindow(w);
  unsaved = null; leaving = 'reload';
  w.on('close', () => { leaving = leaving === 'quit' ? 'quit' : 'close'; });
  w.webContents.on('will-prevent-unload', e => { // the page has unsaved work; preventDefault() here means leave anyway
    const how = leaving; leaving = 'reload';
    if (unsaved) {
      const choice = dialog.showMessageBoxSync(w, askToSave(unsaved.student, unsaved.what));
      if (choice === 0) w.webContents.send('save-and-leave', how); else if (choice === 1) e.preventDefault();
      return;
    }
    const choice = dialog.showMessageBoxSync(w, { type: 'warning', buttons: ['Keep working', 'Discard changes'], defaultId: 0, cancelId: 0, message: "Your latest changes to the key aren't saved.", detail: 'Go back to confirm them, or discard them.' });
    if (choice === 1) e.preventDefault();
  });
  if (process.env.VITE_DEV_SERVER_URL) w.loadURL(process.env.VITE_DEV_SERVER_URL); else w.loadFile(path.join(__dirname, '../../../dist/index.html'));
  const shot = process.env.GRADINGDESK_SCREENSHOT;
  if (shot) w.webContents.on('did-finish-load', async () => {
    await new Promise(r => setTimeout(r, 800));
    await fs.writeFile(shot, (await w.webContents.capturePage()).toPNG());
    app.quit();
  });
}
// Made by scripts/licenses.js. Outside the packed app files, so that another program can open it.
async function openLicenses() {
  const err = await shell.openPath(path.join(app.isPackaged ? process.resourcesPath : path.join(__dirname, '../..'), 'THIRD-PARTY-LICENSES.txt'));
  if (err) dialog.showErrorBox("Couldn't open the licenses", err);
}
function openSettings() { // Macs keep the menu when the window is closed
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('menu:settings'); else { createWindow(); win().webContents.once('did-finish-load', () => win().webContents.send('menu:settings')); }
}
function setMenu() {
  const mac = process.platform === 'darwin', line = { type: 'separator' as const };
  const settings = { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: openSettings };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' as const, submenu: [{ role: 'about' as const }, line, settings, line, { role: 'services' as const }, line, { role: 'hide' as const }, { role: 'hideOthers' as const }, { role: 'unhide' as const }, line, { role: 'quit' as const }] }] : []),
    mac ? { role: 'fileMenu' } : { role: 'fileMenu', submenu: [settings, line, { role: 'quit' }] }, { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
    { role: 'help', submenu: [{ label: 'Open source licenses', click: () => void openLicenses() }, line, { label: `Version ${app.getVersion()}`, enabled: false }] },
  ]));
}
// Two copies would overwrite each other's grades, so a second one hands over to the first and stops.
const onlyCopy = app.requestSingleInstanceLock();
if (!onlyCopy) app.exit(0);
app.on('second-instance', () => { if (!mainWin || mainWin.isDestroyed()) { if (app.isReady()) createWindow(); return; } if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); });
app.whenReady().then(async () => {
  if (!onlyCopy) return;
  setMenu();
  if (!app.isPackaged) app.dock?.setIcon(iconFile()); // `npm start` runs inside Electron's own app, which has Electron's icon
  const s = await loadSettings();
  const saved = [s.workspace, s.home].find(p => p && existsSync(p)); if (saved) currentRoot = saved;
  if (s.workspace && saved !== s.workspace) dialog.showErrorBox('Workspace not found', `${s.workspace} is missing, so GradingDesk opened ${currentRoot} instead. If it is on another drive, connect it and use Open workspace.`);
  createWindow();
});
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
// Finish saves that are still running before quitting. setImmediate: Electron ignores quit() while it's still handling this event.
let settled = false;
app.on('will-quit', e => { if (settled) return; e.preventDefault(); void queue.finally(() => setImmediate(() => { settled = true; app.quit(); })); });

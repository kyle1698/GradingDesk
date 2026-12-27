// Top-level state: what is selected, the key being edited, and the student being graded.
// Assumes the main process owns all files; this side only calls it through invoke().
import { useCallback, useEffect, useRef, useState } from 'react';
import { PdfCache, loadPdf, onStraight, straightMaps } from './pdf';
import { Aligner, type Fits } from './aligner';
import { GradeFormatDialog } from './GradeFormatDialog';
import { MoveDialog, NewDialog } from './NewDialog';
import { StudentsDialog } from './StudentsDialog';
import { manifestToCsv } from '../core/manifest';
import { COURSE_LEVEL, Gradebook, type OpenScore, type Place } from './Gradebook';
import type { GradebookView } from '../core/finalGrades';
import { SectionTag } from './SectionTag';
import { DefaultWorkspaceDialog } from './DefaultWorkspaceDialog';
import { Viewer, type Tool, type View } from './Viewer';
import type { Stroke } from '../core/marks';
import { sortAssignments, type GradeFormat } from '../core/gradeFormat';
import type { Curve } from '../core/curve';
import { locate, placer } from '../core/align';
import { useLayout } from './layout';
import { Column } from './Column';
import { KeyPage } from './KeyPage';
import { parsePoints } from '../core/gradebook';
import { matchPdfs } from '../core/manifest';
import { inOrder, validateRegion, missingKeyQuestions, questionsWithoutPoints } from '../core/regions';
import { gradedQuestions, pointsEarned, type Segment } from '../core/courseGradebook';
import type { PickedFile, Submission } from '../core/submissions';
import type { AnswerKey, KeyDoc, ManifestEntry, Question, Region } from '../core/types';
import './styles.css';

type Student = ManifestEntry & { file?: string; segment?: Segment };
type Views = { studentViews: View[]; keyViews: View[]; notice: string };
type Queue = { classes: string[]; only: 'ungraded' | 'recheck' };
type Stop = { view: 'grading' | 'gradebook'; course: string; place: Place; score?: OpenScore };
type Target = { className: string; id: string };
type Grading = Views & { fits: Fits; strokes: Stroke[]; undo: Stroke[][]; redo: Stroke[][]; student: Student; className: string; file: string; qIndex: number; points: Record<string, string>; dirty: boolean; showFull: boolean; pageMismatch: boolean; queue: Queue | null; regrade: Target[] | null; recheck: string[] };
// queue: students being graded in a row. regrade: visit every question, then these students.
// recheck: questions this student still needs confirmed again.
type KeySave = { course: string; assignment: string; doc: AnswerKey; warning?: string }; // warning: what saving would erase, shown until the teacher decides
type Workspace = { path: string; default: string; chosen: boolean; first: boolean; recents: string[] };

async function invoke(channel: string, ...args: unknown[]): Promise<any> {
  const api = (window as any).api; // read on use: the preload may be missing after a bad build
  if (!api?.invoke) throw new Error('preload not loaded — rebuild and restart with `npm start`');
  return api.invoke(channel, ...args);
}
const MAC = navigator.platform.startsWith('Mac'), MOD = MAC ? '⌘' : 'Ctrl+';
const errorText = (e: any) => String(e?.message ?? e).replace(/^Error invoking remote method '[^']*': (Error: )?/, '');
const WHOLE: Region = { x: 0, y: 0, width: 1, height: 1 };
const grow = (r: Region, m: number): Region => ({ x: r.x - m, y: r.y - m, width: r.width + 2 * m, height: r.height + 2 * m });
const isEmpty = (v?: string) => (v ?? '').trim() === '';
// Whether a question still has to be visited. Without `only`, both ungraded questions and rechecks count.
const isDue = (q: Question, points: Record<string, string>, recheck: string[], only?: Queue['only']) => (only !== 'recheck' && isEmpty(points[q.id])) || (only !== 'ungraded' && recheck.includes(q.id));

async function classWork(c: string, a: string, cl: string): Promise<{ students: Student[]; problems: string[] }> {
  const manifest = await invoke('manifest:read', c, cl); const problems: string[] = manifest.issues.map((i: any) => i.message);
  if (!a) return { students: manifest.entries, problems };
  const [files, segments] = await Promise.all([invoke('pdf:list', c, a, cl), invoke('grade:list', c, a, cl)]);
  const { matched, issues } = matchPdfs(manifest.entries, files);
  const fileOf = new Map(matched.map(m => [m.entry.student_id, m.file]));
  return {
    students: manifest.entries.map((e: ManifestEntry) => ({ ...e, file: fileOf.get(e.student_id), segment: segments[e.student_id] })),
    problems: [...problems, ...issues.filter(i => i.kind !== 'missing-student').map(i => `${cl}: ${i.message}`)], // missing students are shown as tags
  };
}

export default function App() {
  const [ws, setWs] = useState<Workspace>({ path: '', default: '', chosen: true, first: false, recents: [] }); const [askDefault, setAskDefault] = useState(false); const [recentsOpen, setRecentsOpen] = useState(false);
  const [courses, setCourses] = useState<string[]>([]); const [classes, setClasses] = useState<string[]>([]); const [assignments, setAssignments] = useState<string[]>([]);
  const [course, setCourse] = useState(''); const [className, setClassName] = useState(''); const [assignment, setAssignment] = useState('');
  const [linked, setLinked] = useState<{ name: string; gradedCount: number; done: number; total: number; recheck: string[][] }[]>([]); // recheck: per student who needs one, the questions
  const [bulk, setBulk] = useState<Set<string>>(new Set()); const lastClassIdx = useRef(-1);
  const [questions, setQuestions] = useState<Question[]>([]); const [key, setKey] = useState<KeyDoc>({ maxPoints: {} });
  const [hasKeyPdf, setHasKeyPdf] = useState(false); const [keyImgs, setKeyImgs] = useState<string[]>([]); const [keyPages, setKeyPages] = useState(0); const [keyVersion, setKeyVersion] = useState(0); const [keyOpen, setKeyOpen] = useState(false);
  const [saveState, setSaveState] = useState(''); const [held, setHeldState] = useState<KeySave | null>(null); const heldRef = useRef<KeySave | null>(null);
  const [students, setStudents] = useState<Student[]>([]); const [grading, setGrading] = useState<Grading | null>(null); const [gradeStatus, setGradeStatus] = useState(''); const [uploading, setUploading] = useState(false);
  const [issues, setIssues] = useState<string[]>([]); const [shared, setShared] = useState<{ classes: string[]; ids: string[] }[]>([]);
  const { layout, navRef, colRef, reset: resetLayout, dragHeight, dragColumn } = useLayout();
  const [pdfs] = useState(() => new PdfCache(p => invoke('pdf:read', ...p)));
  // What dragging on the key does: 'add' draws new questions until turned off, { id } replaces that question's box once.
  const [drawMode, setDrawMode] = useState<'add' | { id: string } | null>(null);
  const [view, setView] = useState<'grading' | 'gradebook'>('grading'); const [grades, setGrades] = useState<GradebookView | null>(null); const [place, setPlace] = useState<Place>(COURSE_LEVEL);
  // Pages visited, for back and forward. Going back to the grading view keeps whatever is selected there now.
  const [trail, setTrail] = useState<{ stops: Stop[]; at: number }>({ stops: [{ view: 'grading', course: '', place: COURSE_LEVEL }], at: 0 });
  const [toOpen, setToOpen] = useState<OpenScore | null>(null); // a score clicked in the gradebook, opened once its assignment has loaded
  const [format, setFormat] = useState<GradeFormat | null>(null);
  const [formatFor, setFormatFor] = useState<{ course: string; isNew: boolean; format: GradeFormat | null; assignments: string[] } | null>(null); // open dialogs
  const [creating, setCreating] = useState<'class' | 'assignment' | null>(null); const [moving, setMoving] = useState('');
  const [roster, setRoster] = useState<{ students: ManifestEntry[]; elsewhere: Map<string, string> } | null>(null);
  const [sortBy, setSortBy] = useState<'name' | 'section'>(() => localStorage.getItem('assignmentSort') === 'section' ? 'section' : 'name');
  const [tool, setTool] = useState<Tool>('pen'); const [markedCount, setMarkedCount] = useState(0);
  const [aligning, setAligning] = useState(''); const [aligner] = useState(() => new Aligner(invoke, setAligning)); const [opening, setOpening] = useState('');
  // Each load takes a number; a slower, older load sees a newer number and drops its result.
  const assignmentLoad = useRef(0); const classLoad = useRef(0); const gradingLoad = useRef(0);

  const note = useCallback((msgs: string[]) => setIssues(old => [...old, ...msgs.filter((m, i) => !old.includes(m) && msgs.indexOf(m) === i)]), []);
  const attempt = async (fn: () => Promise<unknown>): Promise<boolean> => { try { await fn(); return true; } catch (e) { note([errorText(e)]); return false; } };
  const setHeld = (h: KeySave | null) => { heldRef.current = h; setHeldState(h); };

  // Key autosave: debounced, one at a time. A change that would erase grades is held for confirmation.
  const pendingSave = useRef<KeySave | null>(null); const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined); const saving = useRef<Promise<boolean>>(Promise.resolve(true));
  const writeKey = async (s: KeySave): Promise<boolean> => {
    try {
      const warning: string | null = await invoke('key:save', s.course, s.assignment, s.doc);
      if (warning) { setHeld({ ...s, warning }); setSaveState('Not saved yet'); return false; }
      setSaveState('Saved'); setHeld(null);
    } catch (e) { setSaveState('Save failed'); note([errorText(e)]); return false; }
    if (s.course === course && s.assignment === assignment) await attempt(refreshLinks); // a key change can flag graded students
    return true;
  };
  const flushSave = () => {
    clearTimeout(saveTimer.current); const s = pendingSave.current; pendingSave.current = null;
    if (s) saving.current = saving.current.then(() => writeKey(s));
    return saving.current;
  };
  // Undo for the key editor. Forgotten when the key is reloaded, e.g. after confirming that points are erased, since undo can't bring those back.
  type KeyState = { questions: Question[]; key: KeyDoc };
  const keyPast = useRef<KeyState[]>([]), keyFuture = useRef<KeyState[]>([]);
  const stepKey = (from: KeyState[], to: KeyState[]) => { const s = from.pop(); if (!s) return; to.push({ questions, key }); setDrawMode(null); putKey(s.questions, s.key); };
  const editKey = (qs: Question[], k: KeyDoc) => { keyPast.current.push({ questions, key }); keyFuture.current = []; putKey(qs, k); };
  const putKey = (unsorted: Question[], k: KeyDoc) => {
    const qs = inOrder(unsorted);
    setQuestions(qs); setKey(k); setSaveState('Saving…');
    pendingSave.current = { course, assignment, doc: { questions: qs, maxPoints: k.maxPoints } };
    clearTimeout(saveTimer.current); saveTimer.current = setTimeout(flushSave, 300);
  };

  // Loading
  const closeGrading = () => { gradingLoad.current++; setOpening(''); setGrading(null); pdfs.drop([keyPath]); };
  const loadCourse = async (c: string) => {
    setClasses(c ? await invoke('class:list', c) : []); setAssignments(c ? await invoke('assignment:list', c) : []);
    setShared(c ? await invoke('course:shared-ids', c) : []); setFormat(c ? await invoke('course:format', c) : null);
    const back: string[] = c ? await invoke('gradebook:refresh', c) : [];
    if (back.length) note([`These students were in the class list but missing from the gradebook of ${c}, so they were added back: ${back.join(', ')}. Any points they had are gone, so check their grades.`]);
  };
  const loadCounts = async (c: string, a: string) => {
    const [r, l] = await Promise.all([invoke('assignment:read', c, a), invoke('assignment:linked', c, a)]);
    return { r, show: () => setLinked(l) };
  };
  // A finished key (boxes that all have points) opens collapsed, unless the caller is in the middle of editing it.
  const loadAssignment = async (c: string, a: string, editing = false) => {
    const id = ++assignmentLoad.current;
    closeGrading(); pdfs.drop(); aligner.clear(); setHeld(null); setDrawMode(null); setSaveState(''); setGradeStatus('');
    keyPast.current = []; keyFuture.current = [];
    setQuestions([]); setKey({ maxPoints: {} }); setHasKeyPdf(false); setKeyImgs([]); setKeyPages(0); setLinked([]);
    if (!c || !a) return;
    const { r, show } = await loadCounts(c, a);
    if (id !== assignmentLoad.current) return;
    show(); setQuestions(r.questions); setKey(r.key); setHasKeyPdf(r.hasKeyPdf); setKeyOpen(editing || !r.questions.length || questionsWithoutPoints(r.questions, r.key.maxPoints).length > 0);
    if (!r.hasKeyPdf) return;
    try {
      const { numPages } = await pdfs.doc([c, a, '', 'key.pdf']);
      if (id === assignmentLoad.current) { setKeyPages(numPages); setKeyVersion(id); }
    } catch (e) { if (id === assignmentLoad.current) throw e; } // an outdated load fails when its PDF is dropped
  };
  const loadClass = async (c: string, a: string, cl: string) => {
    const id = ++classLoad.current;
    if (!c || !cl) { setStudents([]); return; }
    const { students, problems } = await classWork(c, a, cl);
    if (id === classLoad.current) { setStudents(students); note(problems); }
  };
  const loadWorkspace = async () => { const w: Workspace = await invoke('workspace:current'); setWs(w); if (w.first) setAskDefault(true); setCourses(await invoke('course:list')); };
  useEffect(() => { void attempt(loadWorkspace); }, []);
  // Key pages are only rendered while the key is open. keyVersion changes whenever the key is reloaded.
  useEffect(() => {
    if (!keyOpen || !keyPages) return;
    let live = true; const load = assignmentLoad.current; setKeyImgs([]);
    void attempt(async () => {
      try {
        for (let n = 1; n <= keyPages; n++) { // show each page as soon as it's ready
          const img = await pdfs.image(keyPath, n); if (!live) return;
          setKeyImgs(imgs => [...imgs, img]);
        }
      } catch (e) { if (live && load === assignmentLoad.current) throw e; } // leaving the assignment drops the PDF, which stops the rendering
    });
    return () => { live = false; };
  }, [keyOpen, keyPages, keyVersion]);

  // Selecting. Anything that leaves or replaces the current view goes through change().
  const okToLeave = async () => {
    await flushSave();
    if (grading?.dirty && !confirm(`Changes for ${grading.student.student_id} aren't saved. Discard them?`)) return false;
    if (heldRef.current && !confirm(`Your question changes to ${heldRef.current.assignment} aren't saved. Discard them?`)) return false;
    if (heldRef.current) await loadAssignment(course, assignment); else closeGrading();
    return true;
  };
  const change = (fn: () => Promise<unknown>) => attempt(async () => { if (await okToLeave()) await fn(); });
  const clearBulk = () => { setBulk(new Set()); lastClassIdx.current = -1; };
  const showCourse = async (c: string) => {
    setCourse(c); setAssignment(''); setClassName(''); clearBulk(); setPlace(COURSE_LEVEL); setGrades(null);
    await loadAssignment(c, ''); await loadClass(c, '', ''); await loadCourse(c);
  };
  const showAssignment = async (a: string) => {
    setAssignment(a); setStudents([]); clearBulk();
    await Promise.all([loadAssignment(course, a), loadClass(course, a, className)]);
  };
  const showClass = async (cl: string) => { setClassName(cl); setStudents([]); setGradeStatus(''); await loadClass(course, assignment, cl); };
  const switchWorkspace = (channel: string, ...args: string[]) => change(async () => {
    if (await invoke(channel, ...args)) await showWorkspace(); // null: picker cancelled
  });
  const showWorkspace = async () => { await showCourse(''); await loadWorkspace(); setView('grading'); setTrail({ stops: [{ view: 'grading', course: '', place: COURSE_LEVEL }], at: 0 }); };
  const openDefault = async () => {
    try { if (await okToLeave()) { await invoke('workspace:use-default'); setAskDefault(false); await showWorkspace(); } return null; } catch (e) { return errorText(e); }
  };
  const pickDefault = async () => { // choosing it for the first time also opens it; changing it in Settings doesn't leave the current workspace
    try { if (!(await invoke('workspace:pick-default'))) return null; } catch (e) { return errorText(e); }
    if (!ws.chosen) return openDefault(); await attempt(loadWorkspace); return null;
  };
  useEffect(() => { (window as any).api?.onSettings(() => { if (!document.querySelector('dialog[open]')) setAskDefault(true); }); }, []); // one window at a time
  const classRowClick = (cl: string, e: React.MouseEvent) => {
    const idx = classes.indexOf(cl);
    if (e.metaKey || e.ctrlKey) { setBulk(prev => { const n = new Set(prev); n.has(cl) ? n.delete(cl) : n.add(cl); return n; }); lastClassIdx.current = idx; return; }
    if (e.shiftKey && lastClassIdx.current >= 0) { setBulk(new Set(classes.slice(Math.min(lastClassIdx.current, idx), Math.max(lastClassIdx.current, idx) + 1))); return; }
    lastClassIdx.current = idx; void change(() => showClass(cl));
  };

  // Linking classes to the assignment
  const linkedNames = new Set(linked.map(l => l.name));
  const refreshLinks = async () => { setBulk(new Set()); (await loadCounts(course, assignment)).show(); await loadClass(course, assignment, className); };
  const link = (names: string[]) => attempt(async () => {
    try { for (const n of names) await invoke('assignment:link', course, assignment, n); } finally { await refreshLinks(); }
  });
  const unlink = (names: string[]) => change(async () => {
    let pdfCount = 0; for (const n of names) pdfCount += (await invoke('pdf:list', course, assignment, n)).filter((f: string) => /\.pdf$/i.test(f)).length;
    const graded = linked.filter(l => names.includes(l.name)).reduce((s, l) => s + l.gradedCount, 0);
    if ((pdfCount || graded) && !confirm(`Remove ${names.join(', ')} from ${assignment}? This moves ${pdfCount} student PDF(s) and the grades of ${graded} student(s) to the trash.`)) return;
    try { for (const n of names) await invoke('assignment:unlink', course, assignment, n); } finally { await refreshLinks(); }
  });
  const importCsv = () => change(async () => {
    const file = await invoke('fs:pick-file', [{ name: 'CSV', extensions: ['csv'] }]); if (file) await replaceList(await invoke('fs:read-text', file));
  });
  // Shows what would change and asks first. False if the answer was no.
  const replaceList = async (text: string): Promise<boolean> => {
    const p = await invoke('manifest:preview', course, className, text);
    const ids = (list: ManifestEntry[]) => list.map(e => `${e.student_id} ${e.name}`).join(', ') || 'none';
    const renamed = p.renamed.map((r: any) => `${r.student_id}: ${r.oldName} → ${r.newName}`).join(', ') || 'none';
    if (!confirm(`Update ${className}?\nAdded: ${ids(p.added)}\nRemoved: ${ids(p.removed)}\nRenamed: ${renamed}${p.issues.length ? `\nIssues: ${p.issues.map((i: any) => i.message).join('; ')}` : ''}`)) return false;
    await invoke('manifest:replace', course, className, text);
    if (assignment) await refreshLinks(); else await loadClass(course, '', className);
    setShared(await invoke('course:shared-ids', course)); return true;
  };
  const editStudents = () => change(async () => {
    const lists = await Promise.all(classes.map(async name => ({ name, entries: (await invoke('manifest:read', course, name)).entries as ManifestEntry[] })));
    setRoster({ students: lists.find(l => l.name === className)!.entries, elsewhere: new Map(lists.filter(l => l.name !== className).flatMap(l => l.entries.map(e => [e.student_id.toLowerCase(), l.name] as [string, string]))) });
  });
  const saveStudents = async (entries: ManifestEntry[]) => { try { if (await replaceList(manifestToCsv(entries))) setRoster(null); return null; } catch (e) { return errorText(e); } };

  // Editing the key
  const uploadKey = () => change(async () => {
    const file = await invoke('fs:pick-file', [{ name: 'PDF', extensions: ['pdf'] }]); if (!file) return;
    const doc = await loadPdf(await invoke('pdf:read-file', file)); const pages = doc.numPages; void doc.destroy(); // check it opens before replacing the old key
    const clear = questions.length > 0 && confirm(`Clear the ${questions.length} existing question box(es)? Cancel keeps them.`);
    await invoke('key:upload-pdf', file, course, assignment);
    await loadAssignment(course, assignment, true);
    if (clear) editKey([], { maxPoints: {} }); else note(missingKeyQuestions(questions, pages));
  });
  const adding = drawMode === 'add' || (!drawMode && !questions.length); // a new key starts out adding
  const redrawing = drawMode && drawMode !== 'add' ? drawMode.id : '';
  let nextNumber = 1; while (questions.some(q => q.id === `q${nextNumber}`)) nextNumber++;
  const nextId = `q${nextNumber}`;
  const drawRegion = (page: number, region: Region) => {
    const err = validateRegion(region); if (err) { note([err]); return; }
    if (redrawing) { editKey(questions.map(q => q.id === redrawing ? { ...q, page, region } : q), key); setDrawMode(null); return; }
    setDrawMode('add');
    justAdded.current = nextId; editKey([...questions, { id: nextId, page, region }], key); // points start empty so a forgotten one is obvious
  };
  // Scrolls only the table, so the key page stays where it is.
  const showRow = (row?: Element | null) => { const box = row?.closest('.key-table'); if (!box || !row) return;
    const a = row.getBoundingClientRect(), b = box.getBoundingClientRect(), HEAD = 32; // the sticky header
    if (a.top < b.top + HEAD) box.scrollTop -= b.top + HEAD - a.top; else if (a.bottom > b.bottom) box.scrollTop += a.bottom - b.bottom;
  };
  const justAdded = useRef('');
  useEffect(() => { // a new box: show its row, ready for typing the points
    const row = justAdded.current && document.querySelector(`tr[data-row="${CSS.escape(justAdded.current)}"]`); justAdded.current = '';
    if (row) { showRow(row); row.querySelector('input')?.focus({ preventScroll: true }); }
  }, [questions]);
  const toggleAdding = () => {
    setDrawMode(adding ? null : 'add'); const rows = document.querySelectorAll('.key-table tbody tr');
    if (!adding) showRow(rows[nextNumber - 1] ?? rows[rows.length - 1]);
  };
  const startRedraw = (id: string) => {
    if (redrawing === id) { setDrawMode(null); return; }
    setDrawMode({ id }); document.querySelector(`[data-question="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center' });
  };
  const removeQuestion = (id: string) => { if (redrawing === id) setDrawMode(null); const { [id]: _, ...maxPoints } = key.maxPoints; editKey(questions.filter(q => q.id !== id), { maxPoints }); };
  const commitMax = (id: string, input: HTMLInputElement) => {
    const old = key.maxPoints[id];
    if (isEmpty(input.value)) { if (old !== undefined) { const { [id]: _, ...maxPoints } = key.maxPoints; editKey(questions, { maxPoints }); } return; }
    const v = parsePoints(input.value);
    if (v === null) { note([`Points for ${id} must be a number like 5 or 7.5.`]); input.value = String(old ?? ''); return; }
    if (v !== old) editKey(questions, { maxPoints: { ...key.maxPoints, [id]: v } });
  };
  const saveKey = async () => {
    pendingSave.current ??= { course, assignment, doc: { questions, maxPoints: key.maxPoints } }; // retries an earlier failed save too
    if (!(await flushSave())) return;
    if (noPoints.length) document.querySelector<HTMLInputElement>('.key-list input.needs')?.focus(); else { setKeyOpen(false); setDrawMode(null); if (className && canGrade) await refreshMarked(className); }
  };
  const confirmHeld = () => attempt(async () => {
    if (!held) return; await invoke('key:save', held.course, held.assignment, held.doc, { erasePoints: true });
    await loadAssignment(held.course, held.assignment, true); await loadClass(course, assignment, className); setSaveState('Saved');
  });
  const exportKey = () => attempt(async () => { await flushSave(); const dest = await invoke('key:export', course, assignment); if (dest) setSaveState(`Exported to ${dest}`); });
  const importKey = () => change(async () => {
    const dir = await invoke('fs:pick-directory'); if (!dir) return;
    const warning: string | null = await invoke('key:import', course, assignment, dir);
    if (warning) {
      if (!confirm(`This key has different questions. ${warning} Import it?`)) return;
      await invoke('key:import', course, assignment, dir, { erasePoints: true });
    }
    await loadAssignment(course, assignment); await loadClass(course, assignment, className);
  });

  // Student submissions. The ID decides the class, whichever one is selected.
  const uploadSubmissions = () => change(async () => {
    const files: PickedFile[] = await invoke('submissions:pick'); if (!files.length) return;
    setUploading(true); setGradeStatus('Matching files…');
    let status = '';
    try {
      const plan: { matches: (Submission & { replaces: boolean; graded: boolean })[]; skipped: string[] } = await invoke('submissions:plan', course, assignment, files);
      const good: typeof plan.matches = []; const problems = plan.skipped.map(s => `Skipped ${s}`);
      for (const [i, m] of plan.matches.entries()) {
        setGradeStatus(`Checking ${i + 1} of ${plan.matches.length}…`);
        try {
          const doc = await loadPdf(await invoke('pdf:read-file', m.path)); const pages = doc.numPages; void doc.destroy(); good.push(m);
          if (keyPages && pages !== keyPages) problems.push(`${m.className}/${m.student_id} has ${pages} page(s) but the key has ${keyPages}, so it will be graded from full pages.`);
        } catch (e) { problems.push(`Skipped ${m.path}: ${errorText(e)}`); }
      }
      note(problems);
      const replaced = good.filter(m => m.replaces), fresh = good.filter(m => !m.replaces); let adding = good;
      if (replaced.length) {
        const choice: 'new' | 'replace' | 'cancel' = await invoke('submissions:ask-replace', replaced.map(m => m.student_id), replaced.filter(m => m.graded).length, fresh.length);
        if (choice === 'cancel') { status = 'Upload cancelled.'; return; }
        if (choice === 'new') adding = fresh;
      }
      if (adding.length) { await invoke('submissions:import', course, assignment, adding); aligner.clear(); }
      const perClass = [...new Set(adding.map(m => m.className))].sort().map(c => `${c} ${adding.filter(m => m.className === c).length}`).join(', ');
      status = `Added ${adding.length} of ${files.length} file(s)${perClass ? `: ${perClass}` : ''}.${adding.length < good.length ? ` Kept the current PDF for ${good.length - adding.length} student(s).` : ''}${good.length ? '' : ' Name each file with the student ID, like 001.pdf.'}`;
      await refreshLinks();
    } finally { setUploading(false); setGradeStatus(status); }
  });

  // Grading
  const keyPath = [course, assignment, '', 'key.pdf'];
  const viewsFor = async (studentPath: string[], fits: Fits, q: Question, full: boolean): Promise<Views> => {
    if (full) { const all = async (p: string[]) => (await pdfs.allPages(p)).map((page, i) => ({ page, box: WHOLE, pageNo: i + 1 })); return { studentViews: await all(studentPath), keyViews: await all(keyPath), notice: '' }; }
    const fit = fits[q.page - 1], keyPage = await pdfs.page(keyPath, q.page), spot = fit && locate(fit, q.region);
    if (fit && spot?.sure) {
      const box = grow(q.region, spot.margin);
      return { studentViews: [{ page: await pdfs.straight(studentPath, q.page, fit), box: onStraight(box), pageNo: q.page, ...straightMaps(fit) }], keyViews: [{ page: keyPage, box }], notice: '' };
    }
    // Not sure where the answer is, so show the whole page and only point at the likely spot.
    const { x, y, width, height } = q.region, place = fit ? placer(fit) : (a: number, b: number): [number, number] => [a, b];
    const outline = [[x, y], [x + width, y], [x + width, y + height], [x, y + height]].map(([a, b]) => place(a, b));
    return { studentViews: [{ page: await pdfs.page(studentPath, q.page), box: WHOLE, outline, pageNo: q.page }], keyViews: [{ page: keyPage, box: grow(q.region, 0.02) }],
      notice: fit ? "This question couldn't be lined up with the key reliably, so here is the whole page. The dashed box is a guess." : "This page doesn't look like the key's page, so here is the whole page. Check that the pages are in order." };
  };
  const prepare = (list: Student[], cls: string) => aligner.prepare(list.filter(s => s.file).map(s => [course, assignment, cls, s.file!]));
  const openStudent = async (student: Student, cls: string, qIndex: number, queue: Queue | null, regrade: Target[] | null = null): Promise<boolean> => {
    if (!student.file) { note([`No PDF for ${student.student_id}`]); return false; }
    const id = ++gradingLoad.current; const path = [course, assignment, cls, student.file];
    pdfs.drop([keyPath, path]); setOpening(`Opening ${student.student_id}…`);
    try {
      const pageMismatch = (await pdfs.doc(path)).numPages !== (await pdfs.doc(keyPath)).numPages;
      const fits = pageMismatch ? [] : await aligner.student(path);
      const strokes: Stroke[] = await invoke('marks:read', course, assignment, cls, student.student_id);
      const views = await viewsFor(path, fits, questions[qIndex], pageMismatch);
      if (id === gradingLoad.current) { setTool('pen'); setGrading({ fits, strokes, undo: [], redo: [], student, className: cls, file: student.file, qIndex, points: { ...student.segment?.points }, dirty: false, showFull: false, pageMismatch, queue, regrade, recheck: student.segment?.recheck ?? [], ...views }); }
      return true;
    } catch (e) {
      if (id !== gradingLoad.current) return true; // another student was opened meanwhile
      note([`${cls}/${student.file}: ${errorText(e)}`]); return false;
    } finally { if (id === gradingLoad.current) setOpening(''); }
  };
  // Typing and drawing share one undo shortcut, since the cursor stays in the points box: it undoes whichever came last.
  const lastEdit = useRef<'marks' | 'text'>('marks');
  const showQuestion = (g: Grading, qIndex: number, showFull = g.showFull) => attempt(async () => {
    const id = ++gradingLoad.current;
    try {
      const views = await viewsFor([course, assignment, g.className, g.file], g.fits, questions[qIndex], showFull || g.pageMismatch);
      if (id === gradingLoad.current) { lastEdit.current = 'marks'; setGrading(now => now && { ...now, qIndex, showFull, ...views }); }
    } catch (e) { if (id === gradingLoad.current) throw e; } // an outdated load fails when its PDF is dropped
  });
  // Opens the first student with an ungraded question; students without a readable PDF are skipped and counted.
  const follow = async (cls: string) => { if (cls !== className) { setClassName(cls); await loadClass(course, assignment, cls); } }; // so the Students column shows who is being graded
  const regradeNext = async (targets: Target[]) => {
    for (const [i, t] of targets.entries()) {
      const s = (await classWork(course, assignment, t.className)).students.find(x => x.student_id === t.id);
      if (s && await openStudent(s, t.className, 0, null, targets.slice(i + 1))) return follow(t.className); // openStudent reports the ones it can't open
    }
    closeGrading(); setGradeStatus('Done.');
  };
  // Every question of every student with a PDF, graded or not. Points stay as they are until changed.
  const gradeAll = async (classNames: string[]) => {
    const targets: Target[] = [];
    for (const cls of classNames) for (const s of (await classWork(course, assignment, cls)).students) if (s.file) targets.push({ className: cls, id: s.student_id });
    if (!targets.length) { setGradeStatus('No student has a PDF yet.'); return; }
    await regradeNext(targets);
  };
  const nextInQueue = async (queue: Queue) => {
    let skipped = 0, rechecks = 0;
    for (const cls of queue.classes) {
      const { students, problems } = await classWork(course, assignment, cls); note(problems); prepare(students, cls);
      for (const s of students) {
        if (!s.file && !s.segment?.present) continue; // N/A
        if (s.segment?.recheck.length) rechecks++;
        const qIndex = questions.findIndex(q => isDue(q, s.segment?.points ?? {}, s.segment?.recheck ?? [], queue.only)); if (qIndex < 0) continue;
        if (s.file && await openStudent(s, cls, qIndex, queue)) {
          await follow(cls);
          return;
        }
        skipped++;
      }
    }
    const left = queue.only === 'ungraded' && rechecks ? ` ${rechecks} student(s) need a recheck.` : '';
    closeGrading(); setGradeStatus((skipped ? `Done, except ${skipped} student(s) with a missing or unreadable PDF.` : queue.only === 'recheck' ? 'All rechecked.' : 'All graded.') + left);
  };
  const setStrokes = (change: (old: Stroke[]) => Stroke[]) => { lastEdit.current = 'marks'; setGrading(g => g && { ...g, dirty: true, strokes: change(g.strokes), undo: [...g.undo, g.strokes], redo: [] }); };
  const undoStroke = () => setGrading(g => g && g.undo.length ? { ...g, dirty: true, strokes: g.undo[g.undo.length - 1], undo: g.undo.slice(0, -1), redo: [...g.redo, g.strokes] } : g);
  const redoStroke = () => setGrading(g => g && g.redo.length ? { ...g, dirty: true, strokes: g.redo[g.redo.length - 1], redo: g.redo.slice(0, -1), undo: [...g.undo, g.strokes] } : g);
  // Writes <id>_marked.pdf for fully graded students whose PDF is missing or out of date.
  const refreshMarked = (cls: string) => attempt(async () => {
    const failed: string[] = [];
    for (const id of await invoke('marked:pending', course, assignment, cls) as string[]) try { await invoke('marked:write', course, assignment, cls, id); } catch (e) { failed.push(errorText(e)); }
    if (cls === className) setMarkedCount(await invoke('marked:count', course, assignment, cls));
    note(failed);
  });
  const toRecheck = linked.flatMap(l => l.recheck);
  const confirmAllRechecks = () => change(async () => {
    const ids = questions.map(q => q.id).filter(id => toRecheck.some(r => r.includes(id)));
    if (!confirm(`Keep the points as they are for all ${toRecheck.length} student(s) marked Recheck?\nQuestions: ${ids.join(', ')}`)) return;
    await invoke('recheck:confirm-all', course, assignment); await refreshLinks();
    for (const l of linked) await refreshMarked(l.name);
    setGradeStatus('All rechecks confirmed.');
  });
  const openMarked = () => attempt(async () => { await refreshMarked(className); await invoke('marked:open', course, assignment, className); });
  const setPoints = (id: string, v: string) => {
    lastEdit.current = 'text';
    if (!/^\d*\.?\d*$/.test(v)) { note(['Points can only be numbers like 7 or 7.5.']); return; }
    setGrading(g => g && { ...g, dirty: true, points: { ...g.points, [id]: v } });
  };
  const confirmGrades = () => attempt(async () => {
    if (!grading) return; const { student, points } = grading;
    const bad = questions.find(q => !isEmpty(points[q.id]) && parsePoints(points[q.id]) === null);
    if (bad) throw new Error(`Points for ${bad.id} aren't a full number: ${points[bad.id]}`);
    const current = questions[grading.qIndex].id, recheck = grading.recheck.filter(id => id !== current);
    await invoke('grade:save', course, assignment, grading.className, student.student_id, points, grading.strokes, current);
    setGrading(g => g && { ...g, dirty: false, recheck }); setGradeStatus(`Saved ${student.student_id}.`);
    (await loadCounts(course, assignment)).show(); await refreshMarked(grading.className);
    if (className) await loadClass(course, assignment, className);
    if (grading.regrade) {
      if (grading.qIndex < questions.length - 1) await showQuestion(grading, grading.qIndex + 1); else await regradeNext(grading.regrade);
      return;
    }
    const order = questions.map((_, i) => (grading.qIndex + 1 + i) % questions.length); // later questions first, current one last
    const next = order.find(i => isDue(questions[i], points, recheck, grading.queue?.only));
    if (next !== undefined) { if (next !== grading.qIndex) await showQuestion(grading, next); }
    else if (grading.queue) await nextInQueue(grading.queue);
    else closeGrading();
  });

  const noPoints = questionsWithoutPoints(questions, key.maxPoints); const keyDone = questions.length > 0 && !noPoints.length;
  const canUpload = !uploading && linked.length > 0;
  const keyProblem = !hasKeyPdf ? 'Upload a key first.' : !questions.length ? 'Draw a box around each question on the key first.' : noPoints.length ? `Give every question points first (${noPoints.join(', ')}).` : held ? 'Confirm or discard your question changes first.' : !keyPages ? "The key isn't loaded yet." : questions.some(x => x.page > keyPages) ? "Some boxes are on pages this key doesn't have. Delete them or replace the key." : '';
  const classProblem = !linked.length ? 'Link a class with the green + first.' : className && !linkedNames.has(className) ? `${className} isn't linked to ${assignment}. Use the green + to link it.` : '';
  const fullPages = !!grading && (grading.showFull || grading.pageMismatch);
  const whyNot = keyProblem || classProblem, keyReady = !keyProblem && saveState !== 'Save failed';
  const canGrade = !whyNot && !uploading;
  const gradeOrder = linked.map(l => l.name).sort((a, b) => Number(b === className) - Number(a === className)); // selected class first, then the rest
  // Line pages up ahead of time, once the key is ready.
  useEffect(() => { if (assignment && className && canGrade) prepare(students, className); }, [students, canGrade]);
  useEffect(() => { setMarkedCount(0); if (assignment && className && canGrade) void refreshMarked(className); }, [assignment, className, canGrade]);
  const gradingRef = useRef<HTMLElement>(null);
  useEffect(() => { gradingRef.current?.scrollIntoView({ block: 'start' }); }, [grading?.student.student_id, grading?.className]);
  const byId = new Map(students.map(s => [s.student_id, s]));
  // Goes through what's ungraded or needs a recheck, or through everything when nothing is.
  const clickStudent = (id: string, question?: string) => {
    const s = byId.get(id); if (!s || !assignment) return;
    if (!canGrade) { setGradeStatus(''); return; } // the reason is already shown next to Grade
    if (!s.file) { setGradeStatus(`${id} has no PDF yet. Use Upload student submissions.`); return; }
    const first = questions.findIndex(q => isDue(q, s.segment?.points ?? {}, s.segment?.recheck ?? []));
    const asked = questions.findIndex(q => q.id === question);
    void change(() => openStudent(s, className, asked >= 0 ? asked : Math.max(0, first), null, asked < 0 && first < 0 ? [] : null));
  };
  useEffect(() => { if (toOpen) { setToOpen(null); clickStudent(toOpen.student_id, toOpen.question); } }, [toOpen]);
  const studentBadge = (id: string) => {
    const s = byId.get(id)!; if (!assignment) return null;
    if (!s.file && !s.segment?.present) return <span className="badge">N/A</span>;
    const n = gradedQuestions(s.segment, questions), finished = questions.length > 0 && n === questions.length;
    return <>{!s.file && <span className="badge warn">Missing</span>}{!!s.segment?.recheck.length && <span className="badge warn" title={s.segment.recheck.join(', ')}>Recheck</span>}
      {(s.file || n > 0) && questions.length > 0 && <span className={`badge ${finished && !s.segment?.recheck.length ? 'done' : ''}`}>{finished ? `${pointsEarned(s.segment!, questions)}/${totalMax} points` : `${n}/${questions.length} graded`}</span>}</>;
  };
  const greyed = assignment ? new Set(classes.filter(c => !linkedNames.has(c))) : undefined;
  const toLink = [...bulk].filter(c => !linkedNames.has(c)); const toUnlink = [...bulk].filter(c => linkedNames.has(c));
  const loadGrades = (c: string) => attempt(async () => setGrades(c ? await invoke('gradebook:read', c) : null));
  // Every move between pages goes through here. `at` is set when moving along the trail instead of adding to it.
  const visit = (s: Stop, at?: number) => change(async () => {
    setTrail(t => at === undefined ? { stops: [...t.stops.slice(0, t.at + 1), s], at: t.at + 1 } : { ...t, at }); setView(s.view);
    if (s.view === 'gradebook') {
      const reload = view !== 'gradebook' || s.course !== course; if (s.course !== course) await showCourse(s.course);
      setPlace(s.place); if (reload) await loadGrades(s.course);
    } else if (s.score) {
      if (s.course !== course) await showCourse(s.course);
      setAssignment(s.score.assignment); setClassName(s.score.className); setStudents([]); clearBulk();
      await Promise.all([loadAssignment(s.course, s.score.assignment), loadClass(s.course, s.score.assignment, s.score.className)]); setToOpen(s.score);
    } else if (assignment) await refreshLinks();
  });
  const stepTo = (by: 1 | -1) => { // skips pages of courses that were deleted or renamed
    let i = trail.at + by; while (trail.stops[i] && trail.stops[i].course && !courses.includes(trail.stops[i].course)) i += by; return trail.stops[i] ? i : null;
  };
  const step = (by: 1 | -1) => { const i = stepTo(by); if (i !== null && !document.querySelector('dialog[open]')) void visit(trail.stops[i], i); };
  const setCurve = (assignment: string | null, curve: Curve | null) => attempt(async () => { await invoke('course:set-curve', course, assignment, curve); setFormat(await invoke('course:format', course)); await loadGrades(course); });
  const editFormat = (n: string) => attempt(async () => setFormatFor({ course: n, isNew: false, format: await invoke('course:format', n), assignments: await invoke('assignment:list', n) }));
  const saveFormat = async (name: string, f: GradeFormat) => {
    try { await invoke(formatFor!.isNew ? 'course:create' : 'course:set-format', name, f); } catch (e) { return errorText(e); }
    if (formatFor!.isNew) void attempt(async () => setCourses(await invoke('course:list'))); else if (name === course) { setFormat(f); if (view === 'gradebook') void loadGrades(name); }
    setFormatFor(null); return null;
  };
  const sectionTag = (a: string) => { const section = format?.assignments[a]?.section; return section && format!.sections.length > 1 && <SectionTag name={section} sections={format!.sections} />; };
  const create = async (name: string, section: string) => {
    try { await invoke(`${creating}:create`, course, name, ...(section ? [section] : [])); } catch (e) { return errorText(e); }
    setCreating(null); void attempt(() => loadCourse(course)); return null;
  };
  const moveTo = async (section: string) => {
    try { await invoke('course:set-section', course, moving, section); setFormat(await invoke('course:format', course)); } catch (e) { return errorText(e); }
    setMoving(''); return null;
  };
  const inSections = !!format && format.sections.length > 1;
  const shortcut = (e: KeyboardEvent) => {
    if (document.querySelector('dialog[open]')) return;
    const mod = e.metaKey || e.ctrlKey, field = e.target instanceof HTMLInputElement ? e.target : null;
    if (mod && (e.key === '[' || e.key === ']') || e.altKey && !field && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); step(e.key === '[' || e.key === 'ArrowLeft' ? -1 : 1); return; }
    const redo = mod && (e.key.toLowerCase() === 'z' && e.shiftKey || e.key === 'y'); if (!redo && !(mod && e.key.toLowerCase() === 'z') || view !== 'grading') return;
    if (grading) {
      if (field && lastEdit.current === 'text') return; // the text field undoes its own typing
      e.preventDefault(); if (redo) redoStroke(); else undoStroke();
    } else if (keyOpen && hasKeyPdf && !(field && (!field.closest('.key-table') || field.value !== field.defaultValue))) { // half-typed points undo themselves
      e.preventDefault(); if (redo) stepKey(keyFuture.current, keyPast.current); else stepKey(keyPast.current, keyFuture.current);
    }
  };
  const leaving = (e: BeforeUnloadEvent) => { void flushSave(); if (grading?.dirty || heldRef.current) e.preventDefault(); }; // the main process then asks
  const latest = useRef({ shortcut, step, leaving }); latest.current = { shortcut, step, leaving };
  useEffect(() => {
    const key = (e: KeyboardEvent) => latest.current.shortcut(e);
    const mouse = (e: MouseEvent) => { if (e.button !== 3 && e.button !== 4) return; e.preventDefault(); if (e.type === 'mouseup') latest.current.step(e.button === 3 ? -1 : 1); }; // 3 and 4: the side buttons
    const leave = (e: BeforeUnloadEvent) => latest.current.leaving(e);
    window.addEventListener('beforeunload', leave); window.addEventListener('keydown', key); window.addEventListener('mousedown', mouse); window.addEventListener('mouseup', mouse);
    return () => { window.removeEventListener('beforeunload', leave); window.removeEventListener('keydown', key); window.removeEventListener('mousedown', mouse); window.removeEventListener('mouseup', mouse); };
  }, []);
  const totalMax = questions.reduce((s, x) => s + (key.maxPoints[x.id] ?? 0), 0);
  const q = grading ? questions[grading.qIndex] : undefined;
  return <div className="app">
    <header><h1>GradingDesk</h1>
      <span className="tools"><button aria-label="Back" title={`Back (${MOD}[ or the mouse's back button)`} disabled={stepTo(-1) === null} onClick={() => step(-1)}>←</button><button aria-label="Forward" title={`Forward (${MOD}] or the mouse's forward button)`} disabled={stepTo(1) === null} onClick={() => step(1)}>→</button></span>
      <span className="tools" role="tablist">{(['grading', 'gradebook'] as const).map(v => <button key={v} role="tab" aria-selected={v === view} className={v === view ? 'on' : ''} onClick={() => { if (v !== view) void visit({ view: v, course, place }); }}>{v === 'grading' ? 'Grading' : 'Gradebook'}</button>)}</span>
      <span className="ws">Workspace: <button className="link" title="Open this folder" onClick={() => attempt(() => invoke('workspace:show'))}>{ws.path}</button></span>
      <button onClick={() => switchWorkspace('workspace:open')}>Open workspace</button><button onClick={() => switchWorkspace('workspace:new')}>New workspace</button><button disabled={ws.chosen && ws.path === ws.default} onClick={() => ws.chosen ? attempt(async () => { const e = await openDefault(); if (e) throw new Error(e); }) : setAskDefault(true)}>Default workspace</button><button onClick={resetLayout}>Reset layout</button>
      <div className="recents"><button onClick={() => setRecentsOpen(o => !o)}>Recent ▾</button>
        {recentsOpen && <><div className="click-away" onClick={() => setRecentsOpen(false)} /><div className="menu">{ws.recents.map(r => <button key={r} onClick={() => { setRecentsOpen(false); if (r !== ws.path) void switchWorkspace('workspace:recent', r); }}>{r}{r === ws.path && <> <span className="badge done">Current</span></>}</button>)}</div></>}</div>
    </header>
    {issues.length > 0 && <div className="banner issues"><ul>{issues.map(i => <li key={i}>{i}</li>)}</ul><button aria-label="Dismiss issues" onClick={() => setIssues([])}>✕</button></div>}
    {shared.length > 0 && <div className="banner issues"><ul>{shared.map(s => <li key={s.classes.join("/")}>Student ID(s) {s.ids.join(", ")} in more than one class: {s.classes.join(', ')}. A student can only be in one class per course, so delete the extra class or import a corrected list.</li>)}</ul></div>}
    {view === 'gradebook' && <Gradebook data={grades ?? { sections: [], assignments: [], students: [], problem: null, former: 0, finalCurve: null }} course={grades ? course : ''} courses={courses} place={place} setPlace={p => visit({ view: 'gradebook', course, place: p })}
      onCourse={c => visit({ view: 'gradebook', course: c, place: COURSE_LEVEL })} onFormat={() => editFormat(course)} onOpen={score => visit({ view: 'grading', course, place, score })} onCurve={setCurve} />}
    <div className={`grading-view ${view === 'grading' ? '' : 'hidden'}`}>
    <div className="navigator" ref={navRef} style={{ height: layout.navHeight }}>
      <Column title="Courses" newLabel="course" items={courses} selected={course} width={layout.colWidths[0]} colRef={colRef(0)}
        onSelect={c => change(() => showCourse(c))}
        onNew={() => setFormatFor({ course: '', isNew: true, format: null, assignments: [] })}
        menuItem={{ label: 'Grade settings', onClick: editFormat }}
        onDelete={n => { if (confirm(`Move course ${n} to the trash?`)) void change(async () => { await invoke('course:delete', n); if (n === course) await showCourse(''); setCourses(await invoke('course:list')); }); }}
        onRename={(from, to) => change(async () => { await invoke('course:rename', from, to); if (from === course) await showCourse(to); setCourses(await invoke('course:list')); })} />
      <div className="col-handle" onMouseDown={dragColumn(0)} />
      <Column title="Classes" newLabel="class" items={classes} selected={className} width={layout.colWidths[1]} colRef={colRef(1)} disabled={!course}
        greyed={greyed} bulk={bulk} badge={n => { const l = linked.find(x => x.name === n); return l && <span className={`badge ${l.total > 0 && l.done === l.total ? 'done' : ''}`}>{l.done}/{l.total} graded</span>; }}
        rowAction={assignment ? n => linkedNames.has(n) ? { label: '✕', onClick: () => unlink([n]) } : { label: '+', className: 'link-btn', onClick: () => link([n]) } : undefined}
        onSelect={classRowClick}
        onNew={() => setCreating('class')}
        onDelete={n => { if (confirm(`Move class ${n}, its student PDFs and all its grades to the trash?`)) void change(async () => { await invoke('class:delete', course, n); clearBulk(); await loadCourse(course); if (n === className) await showClass(''); await loadAssignment(course, assignment); }); }}
        onRename={(from, to) => change(async () => { await invoke('class:rename', course, from, to); clearBulk(); await loadCourse(course); await loadAssignment(course, assignment); if (from === className) await showClass(to); })}
        extra={<>{assignment && toLink.length > 0 && <button onClick={() => link(toLink)}>Link {toLink.length}</button>}{assignment && toUnlink.length > 0 && <button onClick={() => unlink(toUnlink)}>Unlink {toUnlink.length}</button>}</>} />
      <div className="col-handle" onMouseDown={dragColumn(1)} />
      <Column title="Assignments" newLabel="assignment" items={sortAssignments(assignments, format, inSections ? sortBy : 'name')} selected={assignment} width={layout.colWidths[2]} colRef={colRef(2)} disabled={!course} badge={sectionTag}
        onSelect={a => change(() => showAssignment(a))}
        onNew={() => setCreating('assignment')} menuItem={inSections ? { label: 'Change section', onClick: setMoving } : undefined}
        headExtra={inSections && <select className="sort" aria-label="Sort assignments" value={sortBy} onChange={e => { const by = e.target.value as typeof sortBy; setSortBy(by); localStorage.setItem('assignmentSort', by); }}><option value="name">A–Z</option><option value="section">By section</option></select>}
        extra={assignment && classes.length > 0 && (classes.every(c => linkedNames.has(c)) ? <button onClick={() => unlink(linked.map(l => l.name))}>Unlink all classes</button> : <button onClick={() => link(classes.filter(c => !linkedNames.has(c)))}>Link all classes</button>)}
        onDelete={n => { if (confirm(`Move assignment ${n} and its grades to the trash?`)) void change(async () => { await invoke('assignment:delete', course, n); await loadCourse(course); if (n === assignment) await showAssignment(''); }); }}
        onRename={(from, to) => change(async () => { await invoke('assignment:rename', course, from, to); await loadCourse(course); if (from === assignment) await showAssignment(to); })} />
      <div className="col-handle" onMouseDown={dragColumn(2)} />
      <Column title="Students" items={students.map(s => s.student_id)} selected={grading?.className === className ? grading.student.student_id : ''} width={layout.colWidths[3]} colRef={colRef(3)}
        label={id => `${id} ${byId.get(id)?.name ?? ''}`} badge={studentBadge} greyed={assignment ? new Set(students.filter(s => !s.file).map(s => s.student_id)) : undefined}
        empty={className ? 'No students yet. Use Edit students or Import CSV.' : 'Select a class.'} onSelect={id => clickStudent(id)}
        extra={<><button disabled={!className} onClick={editStudents}>Edit students</button><button disabled={!className} onClick={importCsv}>Import CSV</button></>} />
    </div>
    <div className="nav-divider" onMouseDown={dragHeight} />
    {assignment && <div className="assignment-bar">
      <h3>{assignment}{sectionTag(assignment)}</h3>
      <div className="bar-group">
        <div className="bar-row"><h4>Key</h4>
          {hasKeyPdf && !keyPages ? <span className="badge">Loading…</span> : keyReady ? <span className="badge done">Ready</span> : <span className="badge not-ready" title={keyProblem || undefined}>Not ready</span>}
          {keyDone && <span>{questions.length} question(s) · Total points {totalMax} · {keyPages} page(s)</span>}
          {saveState && saveState !== 'Saved' && <span className={`badge ${saveState === 'Save failed' ? 'not-ready' : ''}`}>{saveState}</span>}</div>
        <div className="bar-row">
          <button onClick={uploadKey}>{hasKeyPdf ? 'Replace key PDF' : 'Upload key PDF'}</button>
          <button disabled={!hasKeyPdf || (keyOpen && !grading)} onClick={() => change(async () => { setDrawMode(null); setKeyOpen(true); })}>Edit key</button>
          <button onClick={importKey}>Import key</button>
          <button disabled={!hasKeyPdf || !keyDone} onClick={exportKey}>Export key</button></div>
      </div>
      <div className="bar-group">
        <div className="bar-row"><h4>Grading</h4><span>{opening || gradeStatus} {whyNot}</span>{aligning && <span className="badge">{aligning}</span>}</div>
        <div className="bar-row">
          <button onClick={uploadSubmissions} disabled={!canUpload}>Upload student submissions</button>
          <button title="Only questions without points yet" onClick={() => change(() => nextInQueue({ classes: gradeOrder, only: 'ungraded' }))} disabled={!!keyProblem || uploading || !linked.length}>Grade remaining</button>
          <button title="Every question of every student, including those already graded" onClick={() => change(() => gradeAll(gradeOrder))} disabled={!!keyProblem || uploading || !linked.length}>Grade all</button>
          {toRecheck.length > 0 && <button title="Only questions that changed after they were graded" onClick={() => change(() => nextInQueue({ classes: gradeOrder, only: 'recheck' }))} disabled={!!keyProblem || uploading}>Recheck ({toRecheck.length})</button>}
          {toRecheck.length > 0 && <button title="Accept the points as they are, for key changes that don't affect grades" onClick={confirmAllRechecks} disabled={uploading}>Confirm all rechecks</button>}
          {markedCount > 0 && <button onClick={openMarked}>Marked PDFs ({markedCount})</button>}</div>
      </div>
    </div>}
    <div className="workbench">
      {!assignment && <h2>{[course, className].filter(Boolean).join(' › ') || 'Select a course'}</h2>}
      {held && <div className="banner"><p>{held.warning}</p><button onClick={confirmHeld}>Confirm</button><button onClick={() => attempt(() => loadAssignment(course, assignment, true))}>Discard</button></div>}
      {grading && q && <section className="grading" ref={gradingRef}>
        <div className="grade-top">
          <div className="grade-title"><h3>{grading.recheck.includes(q.id) ? 'Rechecking' : 'Grading'} {grading.student.student_id} {grading.student.name} — {q.id}{grading.pageMismatch && ' (full pages: page count differs from the key)'}</h3>
            {grading.recheck.length > 0 && <span className="badge warn">To recheck: {grading.recheck.join(', ')}</span>}
            <span className="tools" onMouseDown={e => e.preventDefault() /* keeps the cursor in the points box */}>{(['move', 'pen', 'erase'] as Tool[]).map(t => <button key={t} type="button" className={t === tool ? 'on' : ''} aria-pressed={t === tool} onClick={() => setTool(t)}>{t === 'move' ? 'Move' : t === 'pen' ? 'Pen' : 'Eraser'}</button>)}<button type="button" title={`${MOD}Z, or ${MAC ? '⇧⌘' : 'Ctrl+Shift+'}Z to redo`} disabled={!grading.undo.length} onClick={undoStroke}>Undo</button>
              <button type="button" className={fullPages ? 'on' : ''} aria-pressed={fullPages} title={grading.pageMismatch ? "Always on here: the page count differs from the key" : 'Show whole pages instead of just this question'} disabled={grading.pageMismatch} onClick={() => showQuestion(grading, grading.qIndex, !grading.showFull)}>Full pages</button></span></div>
          <form className="grade-bar" onSubmit={e => { e.preventDefault(); void confirmGrades(); }}>
            <label>{q.id} points (max {key.maxPoints[q.id] ?? 'not set'}) <input key={`${grading.className}/${grading.student.student_id}/${q.id}`} autoFocus onFocus={e => e.target.select()} inputMode="decimal" value={grading.points[q.id] ?? ''} onChange={e => setPoints(q.id, e.target.value)} /></label>
            <button type="submit" className="primary">Confirm &amp; save</button>
            <button type="button" disabled={grading.qIndex === 0} onClick={() => showQuestion(grading, grading.qIndex - 1)}>Previous</button><button type="button" disabled={grading.qIndex === questions.length - 1} onClick={() => showQuestion(grading, grading.qIndex + 1)}>Next</button>
            <button type="button" onClick={() => change(async () => {})}>Close</button>
          </form>
          {grading.notice && <p className="notice">{grading.notice}</p>}
        </div>
        <div className="grade-pages" onMouseDown={e => e.preventDefault()}>
          <div><h4>Student</h4>{grading.studentViews.map((v, i) => <Viewer key={i} view={v} label="student answer" marking={{ tool, strokes: grading.strokes, onAdd: s => setStrokes(old => [...old, s]), onErase: gone => setStrokes(old => old.filter(s => !gone.includes(s))) }} />)}</div>
          <div><h4>Key</h4>{grading.keyViews.map((v, i) => <Viewer key={i} view={v} label="key answer" />)}</div>
        </div>
      </section>}
      {assignment && !grading && keyOpen && hasKeyPdf && <section><h3>Key</h3>
        <div className="key-editor">
          <div>{keyImgs.map((img, i) => <div key={i}>{keyPages > 1 && <h4>Page {i + 1} of {keyPages}</h4>}<KeyPage image={img} page={i + 1} questions={questions} drawing={adding || !!redrawing} redrawing={redrawing} onDraw={r => drawRegion(i + 1, r)} /></div>)}</div>
          <div className="key-list">
            <div className="bar-row"><button className={adding ? 'on' : ''} aria-pressed={adding} disabled={adding && !questions.length} onClick={toggleAdding}>+ Add question</button>
              <button className="primary" disabled={!questions.length} onClick={saveKey}>Save key</button></div>
            <p>{redrawing ? `Drag the new box for ${redrawing}.` : adding ? `Drag a box around ${nextId}.` : 'Use Add question for a new box, or Redraw to change one.'}</p>
            {noPoints.length > 0 && <p className="needs-note">Still need points: {noPoints.join(', ')}</p>}
            {questions.length > 0 && <div className="key-table"><table>
              <thead><tr><th>Question</th><th>Page</th><th>Points</th><th>Box</th><th /></tr></thead>
              <tbody>{questions.map(x => <tr key={x.id} data-row={x.id} className={x.id === redrawing ? 'sel' : ''}><td>{x.id}</td><td>{x.page}</td>
                <td><input key={key.maxPoints[x.id]} aria-label={`Points for ${x.id}`} className={key.maxPoints[x.id] === undefined ? 'needs' : ''} inputMode="decimal" defaultValue={key.maxPoints[x.id] ?? ''} onBlur={e => commitMax(x.id, e.currentTarget)} onKeyDown={e => { if (e.key !== 'Enter') return; const next = e.currentTarget.closest('tr')?.nextElementSibling?.querySelector('input'); if (next) next.focus(); else e.currentTarget.blur(); }} /></td>
                <td><button aria-label={`Redraw ${x.id}`} className={x.id === redrawing ? 'on' : ''} onClick={() => startRedraw(x.id)}>{x.id === redrawing ? 'Cancel' : 'Redraw'}</button></td>
                <td><button aria-label={`Delete ${x.id}`} onClick={() => removeQuestion(x.id)}>Delete</button></td></tr>)}</tbody>
              <tfoot><tr><td>Total</td><td /><td>{totalMax}</td><td /><td /></tr></tfoot>
            </table></div>}
          </div>
        </div>
      </section>}
    </div>
    </div>
    {askDefault && <DefaultWorkspaceDialog path={ws.default} chosen={ws.chosen} first={ws.first} onUse={openDefault} onPick={pickDefault} onClose={() => setAskDefault(false)} />}
    {formatFor && <GradeFormatDialog {...formatFor} onSave={saveFormat} onClose={() => setFormatFor(null)} />}
    {creating && <NewDialog kind={creating} taken={creating === 'class' ? classes : assignments} sections={creating === 'assignment' && inSections ? format.sections : []} onSave={create} onClose={() => setCreating(null)} />}
    {moving && format && <MoveDialog assignment={moving} current={format.assignments[moving]?.section ?? ''} sections={format.sections} onSave={moveTo} onClose={() => setMoving('')} />}
    {roster && <StudentsDialog className={className} {...roster} onSave={saveStudents} onClose={() => setRoster(null)} />}
  </div>;
}

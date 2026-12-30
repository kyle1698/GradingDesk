// Top-level state: what is selected, the key being edited, and the student being graded.
// Assumes the main process owns all files; this side only calls it through invoke().
import { useCallback, useEffect, useRef, useState } from 'react';
import { PdfCache, loadPdf, onStraight, straightMaps } from './pdf';
import { Aligner, type Fits } from './aligner';
import { GradeFormatDialog } from './GradeFormatDialog';
import { MoveDialog, NewDialog, type StudentCsv } from './NewDialog';
import { KeySetup } from './KeySetup';
import { Why, bad } from './Why';
import { StudentsDialog } from './StudentsDialog';
import { manifestToCsv } from '../core/manifest';
import { COURSE_LEVEL, Gradebook, type OpenScore, type Place } from './Gradebook';
import type { GradebookView } from '../core/finalGrades';
import { SectionTag } from './SectionTag';
import type { SaveScore } from './ScoreDialog';
import { DefaultWorkspaceDialog } from './DefaultWorkspaceDialog';
import { DueDateDialog } from './DueDateDialog';
import type { Tool, View } from './Viewer';
import { GradingPages } from './GradingPages';
import type { Stroke } from '../core/marks';
import { sortAssignments, type GradebookRules } from '../core/gradebookRules';
import type { Curve } from '../core/curve';
import { locate, placer } from '../core/align';
import { useLayout } from './layout';
import { Column } from './Column';
import { KeyPage } from './KeyPage';
import { describeSave, editedIds } from '../core/edits';
import { parsePoints } from '../core/gradebook';
import { matchPdfs } from '../core/manifest';
import { freshQuestions, inOrder, isDrawn, validateRegion, missingKeyQuestions, questionsWithoutBox, questionsWithoutPoints } from '../core/regions';
import { gradedQuestions, isMissing, pointsEarned, type Segment } from '../core/courseGradebook';
import type { PickedFile, Submission } from '../core/submissions';
import type { AnswerKey, KeyDoc, ManifestEntry, Question, Region } from '../core/types';
import './styles.css';

type Student = ManifestEntry & { file?: string; segment?: Segment };
type Views = { studentViews: View[]; keyViews: View[]; notice: string };
type Queue = { classes: string[]; only: 'ungraded' | 'recheck' };
const SAVED_FOR = 6000; // how long the note about a save stays, in ms; it fades during the last second
type LastPlace = { workspace: string; view: 'grading' | 'gradebook'; course: string; className: string; assignment: string; place: Place; student: { id: string; question?: string } | null };
type Stop = { view: 'grading' | 'gradebook'; course: string; place: Place; score?: OpenScore };
type Target = { className: string; id: string };
type Grading = Views & { fits: Fits; strokes: Stroke[]; undo: Stroke[][]; redo: Stroke[][]; student: Student; className: string; file: string; qIndex: number; points: Record<string, string>; savedPoints: Record<string, string>; savedStrokes: Stroke[]; showFull: boolean; pageMismatch: boolean; queue: Queue | null; regrade: Target[] | null; recheck: string[] };
// savedPoints, savedStrokes: what's in the files, to tell what isn't saved yet. queue: students being graded in a row. regrade: visit every question, then these students.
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
const dueText = (iso: string) => { const [year, month, day] = iso.split('-'); return `${month}/${day}/${year}`; }; // date parts only: no timezone conversion
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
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
  const [linked, setLinked] = useState<{ name: string; gradedCount: number; done: number; total: number; toMark: number; late: number; recheck: string[][]; due: string | null }[]>([]); // toMark: missing and not marked late. recheck: per student who needs one, the questions
  const [bulk, setBulk] = useState<Set<string>>(new Set()); const lastClassIdx = useRef(-1);
  const [questions, setQuestions] = useState<Question[]>([]); const [key, setKey] = useState<KeyDoc>({ maxPoints: {} });
  const [hasKeyPdf, setHasKeyPdf] = useState(false); const [keyImgs, setKeyImgs] = useState<string[]>([]); const [keyPages, setKeyPages] = useState(0); const [keyVersion, setKeyVersion] = useState(0); const [keyOpen, setKeyOpen] = useState(true); const [keySaves, setKeySaves] = useState(0);
  const [saveState, setSaveState] = useState(''); const [held, setHeldState] = useState<KeySave | null>(null); const heldRef = useRef<KeySave | null>(null);
  const [students, setStudents] = useState<Student[]>([]); const [grading, setGrading] = useState<Grading | null>(null); const [gradeStatus, setGradeStatus] = useState(''); const [lastSave, setLastSave] = useState<{ text: string } | null>(null); const [uploading, setUploading] = useState(false);
  const [issues, setIssues] = useState<string[]>([]); const [shared, setShared] = useState<{ classes: string[]; ids: string[] }[]>([]);
  const { layout, navRef, colRef, reset: resetLayout, dragHeight, dragColumn } = useLayout();
  const [pdfs] = useState(() => new PdfCache(p => invoke('pdf:read', ...p)));
  // The question whose box is being drawn, or adjusted. At most one of the two.
  const [drawing, setDrawing] = useState(''); const [adjusting, setAdjusting] = useState(''); const [badPoints, setBadPoints] = useState<Record<string, boolean>>({});
  const stopDrawing = () => { setDrawing(''); setAdjusting(''); };
  const [view, setView] = useState<'grading' | 'gradebook'>('grading'); const [grades, setGrades] = useState<GradebookView | null>(null); const [place, setPlace] = useState<Place>(COURSE_LEVEL);
  // Pages visited, for back and forward. Going back to the grading view keeps whatever is selected there now.
  const [trail, setTrail] = useState<{ stops: Stop[]; at: number }>({ stops: [{ view: 'grading', course: '', place: COURSE_LEVEL }], at: 0 });
  const [toOpen, setToOpen] = useState<OpenScore | null>(null); // a score clicked in the gradebook, opened once its assignment has loaded
  const [format, setFormat] = useState<GradebookRules | null>(null);
  const [formatFor, setFormatFor] = useState<{ course: string; isNew: boolean; format: GradebookRules | null; assignments: string[] } | null>(null); // open dialogs
  const [creating, setCreating] = useState<'class' | 'assignment' | null>(null); const [moving, setMoving] = useState(''); const [dueEditing, setDueEditing] = useState(false);
  const [roster, setRoster] = useState<{ students: ManifestEntry[]; elsewhere: Map<string, string> } | null>(null);
  const [sortBy, setSortBy] = useState<'name' | 'section'>(() => localStorage.getItem('assignmentSort') === 'section' ? 'section' : 'name');
  const [tool, setTool] = useState<Tool>('pen'); const [linkMoves, setLinkMoves] = useState(() => localStorage.getItem('linkMoves') === 'yes'); const [markedCount, setMarkedCount] = useState(0);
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
    if (s.course === course && s.assignment === assignment) { await attempt(refreshLinks); setKeySaves(n => n + 1); } // a key change can flag graded students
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
  const stepKey = (from: KeyState[], to: KeyState[]) => { const s = from.pop(); if (!s) return; to.push({ questions, key }); stopDrawing(); putKey(s.questions, s.key); };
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
    setShared(c ? await invoke('course:shared-ids', c) : []); setFormat(c ? await invoke('course:rules', c) : null);
    const back: string[] = c ? await invoke('gradebook:refresh', c) : [];
    if (back.length) note([`These students were in the class list but not in the gradebook of ${c}, so they were added: ${back.join(', ')}. That's expected if the list was changed outside GradingDesk. If any of them had points before, check their grades.`]);
  };
  const loadCounts = async (c: string, a: string) => {
    const [r, l] = await Promise.all([invoke('assignment:read', c, a), invoke('assignment:linked', c, a)]);
    return { r, show: () => setLinked(l) };
  };
  const loadAssignment = async (c: string, a: string) => {
    const id = ++assignmentLoad.current;
    closeGrading(); pdfs.drop(); aligner.clear(); setHeld(null); stopDrawing(); setBadPoints({}); setSaveState(''); setGradeStatus(''); setLastSave(null);
    keyPast.current = []; keyFuture.current = [];
    setQuestions([]); setKey({ maxPoints: {} }); setHasKeyPdf(false); setKeyImgs([]); setKeyPages(0); setLinked([]);
    if (!c || !a) return;
    const { r, show } = await loadCounts(c, a);
    if (id !== assignmentLoad.current) return;
    show(); setQuestions(r.questions); setKey(r.key); setHasKeyPdf(r.hasKeyPdf); setKeyOpen(true);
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
  useEffect(() => { void attempt(loadWorkspace).then(() => attempt(reopen)).then(() => setReopened(true)); }, []);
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
  const unsaved = grading ? [...editedIds(questions, grading.savedPoints, grading.points), ...(grading.strokes !== grading.savedStrokes ? ['pen marks'] : [])] : []; // what the open student would lose
  const gradingName = grading ? `${grading.student.student_id} ${grading.student.name}`.trim() : '';
  useEffect(() => { void attempt(() => invoke('unsaved:set', unsaved.length ? { student: gradingName, what: unsaved.join(', ') } : null)); }, [gradingName, unsaved.join()]);
  const savedAt = useRef(0); // counts saves, so each one restarts the fade. lastSave is an object so that the same text twice counts as new
  useEffect(() => { if (!lastSave) return; const t = setTimeout(() => setLastSave(null), SAVED_FOR); return () => clearTimeout(t); }, [lastSave]);
  const savedNote = lastSave && <span key={savedAt.current} className="saved" role="status" style={{ animationDelay: `${SAVED_FOR - 1000}ms` }}>{lastSave.text}</span>;
  const okToLeave = async () => {
    await flushSave();
    if (unsaved.length) {
      const answer: 'save' | 'discard' | 'cancel' = await invoke('unsaved:ask', gradingName, unsaved.join(', '));
      if (answer === 'cancel') return false; if (answer === 'save') await writeGrades(); // throws if it can't, which stops the move
    }
    if (heldRef.current && !confirm(`Your question changes to ${heldRef.current.assignment} aren't saved. Discard them?`)) return false;
    if (heldRef.current) await loadAssignment(course, assignment); else closeGrading();
    return true;
  };
  const acted = useRef(false); // the user has gone somewhere, so reopening the last place would get in the way
  const change = (fn: () => Promise<unknown>) => attempt(async () => { acted.current = true; if (await okToLeave()) await fn(); });
  const clearBulk = () => { setBulk(new Set()); lastClassIdx.current = -1; };
  const showCourse = async (c: string) => {
    setCourse(c); setAssignment(''); setClassName(''); clearBulk(); setPlace(COURSE_LEVEL); setGrades(null);
    await loadAssignment(c, ''); await loadClass(c, '', ''); await loadCourse(c);
  };
  const showAssignment = async (a: string) => {
    setAssignment(a); setStudents([]); clearBulk();
    await Promise.all([loadAssignment(course, a), loadClass(course, a, className)]);
  };
  const showClass = async (cl: string) => { setClassName(cl); setStudents([]); setGradeStatus(''); setLastSave(null); await loadClass(course, assignment, cl); };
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
  const saveAndLeave = useRef(async (_how: string) => {}); // set below, once it can save
  useEffect(() => { (window as any).api?.onSaveAndLeave((how: string) => void saveAndLeave.current(how)); }, []);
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
    const file = await invoke('fs:pick-file', [{ name: 'CSV', extensions: ['csv'] }]); if (file && await replaceList(await invoke('fs:read-text', file)) === 'same') note([`${className} already has exactly these students, so nothing changed.`]);
  });
  // Shows what would change and asks first. False if the answer was no.
  const replaceList = async (text: string): Promise<'same' | boolean> => {
    const p = await invoke('manifest:preview', course, className, text);
    if (![p.added, p.removed, p.renamed, p.issues].some(x => x.length)) return 'same';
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
    const clear = questions.length > 0 && confirm(`Clear the ${questions.length} question(s) in the table? Cancel keeps them.`);
    await invoke('key:upload-pdf', file, course, assignment);
    await loadAssignment(course, assignment);
    if (clear) editKey([], { maxPoints: {} }); else note(missingKeyQuestions(questions, pages));
  });
  let nextNumber = 1; while (questions.some(q => q.id === `q${nextNumber}`)) nextNumber++;
  const nextId = `q${nextNumber}`;
  const drawRegion = (page: number, region: Region) => {
    const err = validateRegion(region); if (err) { note([err]); return; }
    const at = questions.findIndex(q => q.id === drawing); if (at < 0) throw new Error(`No question to draw: ${drawing}`);
    // Drawing a first box moves on to the next question without one. Redrawing changes just that box.
    const next = isDrawn(questions[at]) ? undefined : [...questions.slice(at + 1), ...questions.slice(0, at)].find(q => !isDrawn(q));
    justDrawn.current = { id: drawing, next: next?.id ?? '' };
    editKey(questions.map(q => q.id === drawing ? { ...q, page, region } : q), key); setDrawing(next?.id ?? '');
  };
  const adjustRegionOf = (id: string, region: Region) => {
    const err = validateRegion(region); if (err) { note([err]); return; }
    editKey(questions.map(q => q.id === id ? { ...q, region } : q), key);
  };
  const fillTable = (count: number, points: number | undefined) => {
    const each = points === undefined ? 'with no points set' : `worth ${points} point(s) each`, graded = linked.some(l => l.gradedCount > 0);
    if (questions.length && !confirm(`Start the table over with ${count} question(s), ${each}? This clears every box and the points set for each question.${graded ? '\n\nStudents keep the points they were given, but will need a recheck.' : ''}`)) return;
    const fresh = freshQuestions(count); setBadPoints({}); setAdjusting('');
    editKey(fresh, { maxPoints: points === undefined ? {} : Object.fromEntries(fresh.map(q => [q.id, points])) }); setDrawing(fresh[0].id);
  };
  // Scrolls only the table, so the key page stays where it is.
  const showRow = (row?: Element | null) => { const box = row?.closest('.key-table'); if (!box || !row) return;
    const a = row.getBoundingClientRect(), b = box.getBoundingClientRect(), HEAD = 32; // the sticky header
    if (a.top < b.top + HEAD) box.scrollTop -= b.top + HEAD - a.top; else if (a.bottom > b.bottom) box.scrollTop += a.bottom - b.bottom;
  };
  const justDrawn = useRef({ id: '', next: '' });
  useEffect(() => { // a box was drawn: ready for typing its points if it has none, or on to the next question
    const { id, next } = justDrawn.current; justDrawn.current = { id: '', next: '' }; if (!id) return;
    const rowOf = (x: string) => document.querySelector(`tr[data-row="${CSS.escape(x)}"]`);
    showRow(rowOf(next || id)); if (key.maxPoints[id] === undefined) { showRow(rowOf(id)); rowOf(id)?.querySelector('input')?.focus({ preventScroll: true }); }
  }, [questions]);
  const addQuestion = () => { justDrawn.current = { id: '', next: '' }; editKey([...questions, { id: nextId }], key); setAdjusting(''); setDrawing(nextId); setTimeout(() => showRow(document.querySelector(`tr[data-row="${CSS.escape(nextId)}"]`))); };
  const showBox = (id: string) => document.querySelector(`[data-question="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center' });
  const startDrawing = (id: string) => { setAdjusting(''); setDrawing(drawing === id ? '' : id); if (drawing !== id) showBox(id); };
  const startAdjusting = (id: string) => { setDrawing(''); setAdjusting(adjusting === id ? '' : id); if (adjusting !== id) showBox(id); };
  const removeQuestion = (id: string) => { if (drawing === id || adjusting === id) stopDrawing(); setBadPoints(b => ({ ...b, [id]: false })); const { [id]: _, ...maxPoints } = key.maxPoints; editKey(questions.filter(q => q.id !== id), { maxPoints }); };
  const commitMax = (id: string, input: HTMLInputElement) => {
    const old = key.maxPoints[id];
    setBadPoints(b => ({ ...b, [id]: !isEmpty(input.value) && parsePoints(input.value) === null }));
    if (isEmpty(input.value)) { if (old !== undefined) { const { [id]: _, ...maxPoints } = key.maxPoints; editKey(questions, { maxPoints }); } return; }
    const v = parsePoints(input.value);
    if (v === null) return; // the box turns red and says so
    if (v !== old) editKey(questions, { maxPoints: { ...key.maxPoints, [id]: v } });
  };
  const retrySave = () => { pendingSave.current ??= { course, assignment, doc: { questions, maxPoints: key.maxPoints } }; void flushSave(); };
  const confirmHeld = () => attempt(async () => {
    if (!held) return; await invoke('key:save', held.course, held.assignment, held.doc, { erasePoints: true });
    await loadAssignment(held.course, held.assignment); await loadClass(course, assignment, className); setSaveState('Saved');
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
    if (!isDrawn(q)) throw new Error(`${q.id} has no box on the key yet.`);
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
      if (id === gradingLoad.current) { setTool('pen'); setGrading({ fits, strokes, undo: [], redo: [], student, className: cls, file: student.file, qIndex, points: { ...student.segment?.points }, savedPoints: { ...student.segment?.points }, savedStrokes: strokes, showFull: false, pageMismatch, queue, regrade, recheck: student.segment?.recheck ?? [], ...views }); }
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
        if (!s.segment?.present) continue; // N/A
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
  const setStrokes = (change: (old: Stroke[]) => Stroke[]) => { lastEdit.current = 'marks'; setGrading(g => g && { ...g, strokes: change(g.strokes), undo: [...g.undo, g.strokes], redo: [] }); };
  const undoStroke = () => setGrading(g => g && g.undo.length ? { ...g, strokes: g.undo[g.undo.length - 1], undo: g.undo.slice(0, -1), redo: [...g.redo, g.strokes] } : g);
  const redoStroke = () => setGrading(g => g && g.redo.length ? { ...g, strokes: g.redo[g.redo.length - 1], redo: g.redo.slice(0, -1), undo: [...g.undo, g.strokes] } : g);
  // Writes <id>_marked.pdf for fully graded students whose PDF is missing or out of date.
  const refreshMarked = (cls: string) => attempt(async () => {
    const failed: string[] = [];
    for (const id of await invoke('marked:pending', course, assignment, cls) as string[]) try { await invoke('marked:write', course, assignment, cls, id); } catch (e) { failed.push(errorText(e)); }
    if (cls === className) setMarkedCount(await invoke('marked:count', course, assignment, cls));
    note(failed);
  });
  const toRecheck = linked.flatMap(l => l.recheck), selectedLinked = linked.find(l => l.name === className), toMark = selectedLinked?.toMark ?? 0, late = selectedLinked?.late ?? 0;
  const confirmAllRechecks = () => change(async () => {
    const ids = questions.map(q => q.id).filter(id => toRecheck.some(r => r.includes(id)));
    if (!confirm(`Keep the points as they are for all ${toRecheck.length} student(s) marked Recheck?\nQuestions: ${ids.join(', ')}`)) return;
    await invoke('recheck:confirm-all', course, assignment); await refreshLinks();
    for (const l of linked) await refreshMarked(l.name);
    setGradeStatus('All rechecks confirmed.');
  });
  // The teacher decides what's late, whenever they like. The flag stays when the work comes in.
  const markMissingLate = () => change(async () => {
    if (!confirm(`Mark ${toMark} student(s) in ${className} who haven't turned in ${assignment} as late?\n\nThey still count as missing until it's turned in. Then the late penalty applies.`)) return;
    await invoke('late:mark-missing', course, assignment, className); await refreshLinks();
  });
  const clearLate = () => change(async () => {
    if (!confirm(`Clear the late tag from ${late} student(s) in ${className} for ${assignment}?\n\nThis includes work that's already turned in and tags added individually.`)) return;
    await invoke('late:clear', course, assignment, className); await refreshLinks();
  });
  const saveDueDate = async (due: string | null): Promise<string | null> => {
    try { await invoke('due:set', course, assignment, className, due); } catch (e) { return errorText(e); }
    setLinked(now => now.map(l => l.name === className ? { ...l, due } : l)); setDueEditing(false); return null;
  };
  const setLate = (late: boolean) => attempt(async () => {
    if (!grading) return; const { className: cls, student: { student_id } } = grading;
    await invoke('late:set', course, assignment, cls, student_id, late);
    setGrading(g => g && g.student.student_id === student_id && g.student.segment ? { ...g, student: { ...g.student, segment: { ...g.student.segment, late } } } : g);
    if (className) await loadClass(course, assignment, className);
  });
  const openMarked = () => attempt(async () => { await refreshMarked(className); await invoke('marked:open', course, assignment, className); });
  const setPoints = (id: string, v: string) => {
    lastEdit.current = 'text';
    setGrading(g => g && { ...g, points: { ...g.points, [id]: v } });
  };
  // Writes every edit of the open student. `confirmed` is a question that was looked at, which also clears its recheck.
  const writeGrades = async (confirmed?: string): Promise<string[]> => {
    if (!grading) throw new Error('No student is open.'); const { student, points, strokes } = grading;
    const wrong = questions.find(q => !isEmpty(points[q.id]) && parsePoints(points[q.id]) === null);
    if (wrong) { if (questions[grading.qIndex].id !== wrong.id) await showQuestion(grading, questions.indexOf(wrong)); throw new Error(`Points for ${wrong.id} aren't a number: ${points[wrong.id]}`); }
    const wrote = [...describeSave(questions, key.maxPoints, grading.savedPoints, points, confirmed && grading.recheck.includes(confirmed) ? confirmed : null), ...(strokes !== grading.savedStrokes ? ['pen marks'] : [])];
    const recheck = grading.recheck.filter(id => id !== confirmed);
    await invoke('grade:save', course, assignment, grading.className, student.student_id, points, strokes, confirmed);
    setGrading(g => g && { ...g, savedPoints: points, savedStrokes: strokes, recheck });
    setGradeStatus(''); savedAt.current++; setLastSave({ text: wrote.length ? `Saved ${gradingName}: ${wrote.join(', ')}` : `Nothing new to save for ${gradingName}` });
    (await loadCounts(course, assignment)).show(); await refreshMarked(grading.className);
    if (className) await loadClass(course, assignment, className);
    return recheck;
  };
  const saveGrades = () => attempt(() => writeGrades());
  saveAndLeave.current = async how => { if (await saveGrades()) await attempt(() => invoke('unsaved:leave', how)); };
  const saveAndNext = () => attempt(async () => {
    if (!grading) return; const { points } = grading, recheck = await writeGrades(questions[grading.qIndex].id);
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

  const noPoints = questionsWithoutPoints(questions, key.maxPoints), noBox = questionsWithoutBox(questions); const keyDone = questions.length > 0 && !noPoints.length && !noBox.length;
  const some = (ids: string[]) => ids.length > 6 ? `${ids.slice(0, 5).join(', ')} and ${ids.length - 5} more` : ids.join(', ');
  const canUpload = !uploading && linked.length > 0;
  const keyProblem = !hasKeyPdf ? 'Upload a key first.' : !questions.length ? 'Enter the number of questions below.' : noBox.length ? `Needs a box: ${some(noBox)}.${noPoints.length ? ` Needs points: ${some(noPoints)}.` : ''}` : noPoints.length ? `Needs points: ${some(noPoints)}.` : held ? 'Confirm or discard your question changes first.' : !keyPages ? "The key isn't loaded yet." : questions.some(x => x.page! > keyPages) ? "Some boxes are on pages this key doesn't have. Redraw them or replace the key." : '';
  const classProblem = !linked.length ? 'Link a class first, with its green + or Link all classes.' : className && !linkedNames.has(className) ? `${className} isn't linked to ${assignment}. Use the green + to link it.` : '';
  const fullPages = !!grading && (grading.showFull || grading.pageMismatch);
  const whyNot = keyProblem || classProblem, keyReady = !keyProblem && saveState !== 'Save failed';
  const canGrade = !whyNot && !uploading;
  const gradeOrder = linked.map(l => l.name).sort((a, b) => Number(b === className) - Number(a === className)); // selected class first, then the rest
  // Line pages up ahead of time, once the key is ready.
  useEffect(() => { if (assignment && className && canGrade) prepare(students, className); }, [students, canGrade]);
  useEffect(() => { setMarkedCount(0); if (assignment && className && canGrade) void refreshMarked(className); }, [assignment, className, canGrade]);
  useEffect(() => { if (keySaves && assignment && className && canGrade) void refreshMarked(className); }, [keySaves]);
  const gradingRef = useRef<HTMLElement>(null);
  useEffect(() => { gradingRef.current?.scrollIntoView({ block: 'start' }); }, [grading?.student.student_id, grading?.className]);
  const byId = new Map(students.map(s => [s.student_id, s]));
  // Goes through what's ungraded or needs a recheck, or through everything when nothing is.
  const clickStudent = (id: string, question?: string) => {
    const s = byId.get(id); if (!s || !assignment) return;
    if (!canGrade) { setGradeStatus(''); return; } // the reason is already shown next to Grade
    if (!s.file) { setGradeStatus(`${id} has no PDF yet. Use Upload student submissions.`); return; }
    void change(async () => {
      const now = (await classWork(course, assignment, className)).students.find(x => x.student_id === id) ?? s; // leaving the last student may have saved this one
      const first = questions.findIndex(q => isDue(q, now.segment?.points ?? {}, now.segment?.recheck ?? [])), asked = questions.findIndex(q => q.id === question);
      await openStudent(now, className, asked >= 0 ? asked : Math.max(0, first), null, asked < 0 && first < 0 ? [] : null);
    });
  };
  useEffect(() => { if (toOpen) { setToOpen(null); clickStudent(toOpen.student_id, toOpen.question); } }, [toOpen]);
  const studentBadge = (id: string) => {
    const s = byId.get(id)!; if (!assignment) return null;
    if (!s.segment?.present) return <span className="badge">N/A</span>;
    const n = gradedQuestions(s.segment, questions), finished = questions.length > 0 && n === questions.length;
    return <>{isMissing(s.segment) && <span className="badge missing">Missing</span>}{s.segment.late && <span className="badge warn">Late</span>}{!!s.segment?.recheck.length && <span className="badge warn" title={s.segment.recheck.join(', ')}>Recheck</span>}
      {(s.file || n > 0) && questions.length > 0 && <span className={`badge ${finished && !s.segment?.recheck.length ? 'done' : ''}`}>{finished ? `${pointsEarned(s.segment!, questions)}/${totalMax} points` : `${n}/${questions.length} graded`}</span>}</>;
  };
  const greyed = assignment ? new Set(classes.filter(c => !linkedNames.has(c))) : undefined;
  const toLink = [...bulk].filter(c => !linkedNames.has(c)); const toUnlink = [...bulk].filter(c => linkedNames.has(c));
  const loadGrades = (c: string) => attempt(async () => setGrades(c ? await invoke('gradebook:read', c) : null));
  const lateHistory = (how: 'undo' | 'redo') => attempt(async () => {
    const r = await invoke(`late:${how}`, course); if (!r) return;
    setGradeStatus(r.message);
    setGrading(g => {
      if (!g || g.className !== r.className || assignment !== r.assignment || !g.student.segment) return g;
      const change = r.changes.find((c: { student_id: string }) => c.student_id === g.student.student_id); if (!change) return g;
      return { ...g, student: { ...g.student, segment: { ...g.student.segment!, late: change.late } } };
    });
    if (r.assignment === assignment) await refreshLinks(); else await loadCourse(course);
    if (view === 'gradebook') await loadGrades(course);
  });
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
  // Opens the app where it was when it closed. Anything deleted or renamed since then is left out.
  const [reopened, setReopened] = useState(false);
  const reopen = async () => {
    const text = localStorage.getItem('lastPlace'); if (!text) return;
    let last: LastPlace; try { last = JSON.parse(text); } catch (e) { throw new Error(`Couldn't read where you left off, so GradingDesk opened to the start. (${errorText(e)})`); }
    const w: Workspace = await invoke('workspace:current');
    if (last.workspace !== w.path || !(await invoke('course:list')).includes(last.course)) return;
    const c = last.course, [cls, all]: string[][] = await Promise.all([invoke('class:list', c), invoke('assignment:list', c)]);
    const cl = cls.includes(last.className) ? last.className : '', a = all.includes(last.assignment) ? last.assignment : '';
    const p = { ...last.place, cls: cls.includes(last.place.cls) ? last.place.cls : '', assignment: all.includes(last.place.assignment) ? last.place.assignment : '' };
    if (acted.current) return; await showCourse(c); if (acted.current) return;
    setPlace(p); setView(last.view); setTrail({ stops: [{ view: last.view, course: c, place: p }], at: 0 }); setAssignment(a); setClassName(cl);
    await Promise.all([loadAssignment(c, a), loadClass(c, a, cl), last.view === 'gradebook' ? invoke('gradebook:read', c).then(setGrades) : null]);
    if (!acted.current && a && cl && last.student && last.view === 'grading') setToOpen({ className: cl, student_id: last.student.id, assignment: a, question: last.student.question });
  };
  useEffect(() => {
    if (!reopened || !ws.path) return;
    const student = grading ? { id: grading.student.student_id, question: questions[grading.qIndex]?.id } : null;
    localStorage.setItem('lastPlace', JSON.stringify({ workspace: ws.path, view, course, className: grading?.className ?? className, assignment, place, student } satisfies LastPlace));
  }, [reopened, ws.path, view, course, className, assignment, place, grading?.student.student_id, grading?.className, grading?.qIndex]);
  const stepTo = (by: 1 | -1) => { // skips pages of courses that were deleted or renamed
    let i = trail.at + by; while (trail.stops[i] && trail.stops[i].course && !courses.includes(trail.stops[i].course)) i += by; return trail.stops[i] ? i : null;
  };
  const step = (by: 1 | -1) => { const i = stepTo(by); if (i !== null && !document.querySelector('dialog[open]')) void visit(trail.stops[i], i); };
  const setCurve = (assignment: string | null, curve: Curve | null) => attempt(async () => { await invoke('course:set-curve', course, assignment, curve); setFormat(await invoke('course:rules', course)); await loadGrades(course); });
  const saveScore: SaveScore = async (s, a, late, choice) => { try { await invoke('score:set', course, a, s.className, s.student_id, late, choice); } catch (e) { return errorText(e); } await loadGrades(course); return null; };
  const editFormat = (n: string) => attempt(async () => setFormatFor({ course: n, isNew: false, format: await invoke('course:rules', n), assignments: await invoke('assignment:list', n) }));
  const saveFormat = async (name: string, f: GradebookRules) => {
    try { await invoke(formatFor!.isNew ? 'course:create' : 'course:set-rules', name, f); } catch (e) { return errorText(e); }
    if (formatFor!.isNew) void attempt(async () => setCourses(await invoke('course:list'))); else if (name === course) { setFormat(f); if (view === 'gradebook') void loadGrades(name); }
    setFormatFor(null); return null;
  };
  const sectionTag = (a: string) => { const section = format?.assignments[a]?.section; return section && format!.sections.length > 1 && <SectionTag name={section} sections={format!.sections} />; };
  const pickCsv = async (): Promise<StudentCsv | null> => {
    let file = '', text = '';
    try {
      const picked: string | null = await invoke('fs:pick-file', [{ name: 'CSV', extensions: ['csv'] }]); if (!picked) return null;
      file = picked.split(/[\\/]/).pop()!; text = await invoke('fs:read-text', picked);
      const p = await invoke('manifest:preview', course, '', text); // '': a class that doesn't exist yet
      return { file, text, count: p.added.length, notes: p.issues.map((i: { message: string }) => i.message), problem: p.added.length ? null : 'This file has no students in it.' };
    } catch (e) { return { file, text, count: 0, notes: [], problem: errorText(e) }; }
  };
  const create = async (name: string, section: string, csv?: string) => {
    try { await invoke(`${creating}:create`, course, name, ...(creating === 'class' ? [csv] : section ? [section] : [])); } catch (e) { return errorText(e); }
    setCreating(null); void attempt(() => loadCourse(course)); return null;
  };
  const moveTo = async (section: string) => {
    try { await invoke('course:set-section', course, moving, section); setFormat(await invoke('course:rules', course)); } catch (e) { return errorText(e); }
    setMoving(''); return null;
  };
  const inSections = !!format && format.sections.length > 1;
  const shortcut = (e: KeyboardEvent) => {
    if (document.querySelector('dialog[open]')) return;
    if (e.key === 'Escape' && (drawing || adjusting)) { stopDrawing(); return; }
    const mod = e.metaKey || e.ctrlKey, field = e.target instanceof HTMLInputElement ? e.target : null;
    if (mod && (e.key === '[' || e.key === ']') || e.altKey && !field && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); step(e.key === '[' || e.key === 'ArrowLeft' ? -1 : 1); return; }
    if (mod && e.key.toLowerCase() === 's' && !e.shiftKey && !e.altKey) { e.preventDefault(); if (view === 'grading' && grading) { if (unsaved.length && !e.repeat) void saveGrades(); } else void flushSave(); return; }
    const redo = mod && (e.key.toLowerCase() === 'z' && e.shiftKey || e.key === 'y'), undo = mod && e.key.toLowerCase() === 'z'; if (!redo && !undo) return;
    if (view === 'grading' && grading) {
      if (field && lastEdit.current === 'text') return; // the text field undoes its own typing
      if (redo ? grading.redo.length : grading.undo.length) { e.preventDefault(); if (redo) redoStroke(); else undoStroke(); return; }
    } else if (view === 'grading' && keyOpen && hasKeyPdf) {
      if (field && (!field.closest('.key-table') || field.value !== field.defaultValue)) return; // half-typed points undo themselves
      if (redo ? keyFuture.current.length : keyPast.current.length) { e.preventDefault(); if (redo) stepKey(keyFuture.current, keyPast.current); else stepKey(keyPast.current, keyFuture.current); return; }
    }
    if (field) return; // other inputs, including due dates, use their own text undo
    e.preventDefault(); void lateHistory(redo ? 'redo' : 'undo');
  };
  const leaving = (e: BeforeUnloadEvent) => { void flushSave(); if (unsaved.length || heldRef.current) e.preventDefault(); }; // the main process then asks
  const latest = useRef({ shortcut, step, leaving }); latest.current = { shortcut, step, leaving };
  useEffect(() => {
    const key = (e: KeyboardEvent) => latest.current.shortcut(e);
    const mouse = (e: MouseEvent) => { if (e.button !== 3 && e.button !== 4) return; e.preventDefault(); if (e.type === 'mouseup') latest.current.step(e.button === 3 ? -1 : 1); }; // 3 and 4: the side buttons
    const leave = (e: BeforeUnloadEvent) => latest.current.leaving(e);
    window.addEventListener('beforeunload', leave); window.addEventListener('keydown', key); window.addEventListener('mousedown', mouse); window.addEventListener('mouseup', mouse);
    return () => { window.removeEventListener('beforeunload', leave); window.removeEventListener('keydown', key); window.removeEventListener('mousedown', mouse); window.removeEventListener('mouseup', mouse); };
  }, []);
  const totalMax = questions.reduce((s, x) => s + (key.maxPoints[x.id] ?? 0), 0), today = localToday();
  const q = grading ? questions[grading.qIndex] : undefined;
  const notNumber = !!q && !/^\s*\d*\.?\d*\s*$/.test(grading!.points[q.id] ?? '');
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
      onCourse={c => visit({ view: 'gradebook', course: c, place: COURSE_LEVEL })} onFormat={() => editFormat(course)} onOpen={score => visit({ view: 'grading', course, place, score })} onCurve={setCurve} onScore={saveScore} />}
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
        greyed={greyed} bulk={bulk} badge={n => { const l = linked.find(x => x.name === n); return l && <><span className={`badge ${l.total > 0 && l.done === l.total ? 'done' : ''}`}>{l.done}/{l.total} graded</span>{l.due && <span className={`badge ${l.due < today ? 'warn' : 'done'}`} title={`Due ${dueText(l.due)}`}>{dueText(l.due)}</span>}</>; }}
        rowAction={assignment ? n => linkedNames.has(n) ? { label: '✕', onClick: () => unlink([n]) } : { label: '+', className: 'link-btn', onClick: () => link([n]) } : undefined}
        onSelect={classRowClick}
        onNew={() => setCreating('class')}
        onDelete={n => { if (confirm(`Move class ${n}, its student PDFs and all its grades to the trash?`)) void change(async () => { await invoke('class:delete', course, n); clearBulk(); await loadCourse(course); if (n === className) await showClass(''); await loadAssignment(course, assignment); }); }}
        onRename={(from, to) => change(async () => { await invoke('class:rename', course, from, to); clearBulk(); await loadCourse(course); await loadAssignment(course, assignment); if (from === className) await showClass(to); })}
        extra={<>
          <button disabled={!assignment || !selectedLinked} title={!assignment ? 'Select an assignment' : !selectedLinked ? 'Select a linked class' : ''} onClick={() => setDueEditing(true)}>{selectedLinked?.due ? 'Edit due date' : 'Add due date'}</button>
          {assignment && toLink.length > 0 && <button onClick={() => link(toLink)}>Link {toLink.length}</button>}{assignment && toUnlink.length > 0 && <button onClick={() => unlink(toUnlink)}>Unlink {toUnlink.length}</button>}
          {toMark > 0 && <button title={`Everyone in ${className} who hasn't turned it in`} onClick={markMissingLate} disabled={uploading}>Mark missing as late ({toMark})</button>}
          {late > 0 && <button title={`Every late tag in ${className}, including tags added individually`} onClick={clearLate} disabled={uploading}>Clear late tags ({late})</button>}
        </>} />
      <div className="col-handle" onMouseDown={dragColumn(1)} />
      <Column title="Assignments" newLabel="assignment" items={sortAssignments(assignments, format, inSections ? sortBy : 'name')} selected={assignment} width={layout.colWidths[2]} colRef={colRef(2)} disabled={!course} badge={sectionTag}
        onSelect={a => change(() => showAssignment(a))}
        onNew={() => setCreating('assignment')} menuItem={inSections ? { label: 'Change section', onClick: setMoving } : undefined}
        headExtra={inSections && <select className="sort" aria-label="Sort assignments" value={sortBy} onChange={e => { const by = e.target.value as typeof sortBy; setSortBy(by); localStorage.setItem('assignmentSort', by); }}><option value="name">A–Z</option><option value="section">Section</option></select>}
        extra={assignment && <>{classes.length > 0 && (classes.every(c => linkedNames.has(c)) ? <button onClick={() => unlink(linked.map(l => l.name))}>Unlink all classes</button> : <button onClick={() => link(classes.filter(c => !linkedNames.has(c)))}>Link all classes</button>)}
          <button onClick={uploadSubmissions} disabled={!canUpload} title={linked.length ? `PDFs for ${assignment}, named with the student ID` : 'Link a class first'}>Upload student submissions</button></>}
        onDelete={n => { if (confirm(`Move assignment ${n} and its grades to the trash?`)) void change(async () => { await invoke('assignment:delete', course, n); await loadCourse(course); if (n === assignment) await showAssignment(''); }); }}
        onRename={(from, to) => change(async () => { await invoke('assignment:rename', course, from, to); await loadCourse(course); if (from === assignment) await showAssignment(to); })} />
      <div className="col-handle" onMouseDown={dragColumn(2)} />
      <Column title="Students" items={students.map(s => s.student_id)} selected={grading?.className === className ? grading.student.student_id : ''} width={layout.colWidths[3]} colRef={colRef(3)}
        label={id => `${id} ${byId.get(id)?.name ?? ''}`} badge={studentBadge} greyed={assignment ? new Set(students.filter(s => !s.file).map(s => s.student_id)) : undefined}
        empty={className ? 'No students yet. Use Edit students or Import manifest.' : 'Select a class.'} onSelect={id => clickStudent(id)}
        extra={<><button disabled={!className} onClick={editStudents}>Edit students</button><button disabled={!className} onClick={importCsv} title="A CSV file with the columns student_id,name">Import manifest</button></>} />
    </div>
    <div className="nav-divider" onMouseDown={dragHeight} />
    {assignment && <div className="assignment-bar">
      <h3>{assignment}{sectionTag(assignment)}</h3>
      <div className="bar-group">
        <div className="bar-row"><h4>Key</h4>
          {hasKeyPdf && !keyPages ? <span className="badge">Loading…</span> : keyReady ? <span className="badge done">Valid</span> : <><span className="badge not-ready">Invalid</span>{keyProblem && <span className="needs-note">{keyProblem}</span>}</>}
          {keyDone && <span>{questions.length} question(s) · Total points {totalMax} · {keyPages} page(s)</span>}
          {saveState && saveState !== 'Saved' && <span className={`badge ${saveState === 'Save failed' ? 'not-ready' : ''}`}>{saveState}</span>}{saveState === 'Save failed' && <button onClick={retrySave}>Try again</button>}</div>
        <div className="bar-row">
          <button onClick={uploadKey}>{hasKeyPdf ? 'Replace key PDF' : 'Upload key PDF'}</button>
          <button disabled={!hasKeyPdf} onClick={() => keyOpen && !grading ? (stopDrawing(), setKeyOpen(false)) : change(async () => { stopDrawing(); setKeyOpen(true); })}>{keyOpen && !grading ? 'Hide key' : 'Show key'}</button>
          <button onClick={importKey}>Import key</button>
          <button disabled={!hasKeyPdf || !keyDone} onClick={exportKey}>Export key</button></div>
      </div>
      <div className="bar-group">
        <div className="bar-row"><h4>Grading</h4><span>{opening || gradeStatus}</span>{!grading && !opening && savedNote}{whyNot && <span className="needs-note">{keyProblem ? 'The key has to be valid first.' : classProblem}</span>}{aligning && <span className="badge">{aligning}</span>}</div>
        <div className="bar-row">
          <button title="Only questions without points yet" onClick={() => change(() => nextInQueue({ classes: gradeOrder, only: 'ungraded' }))} disabled={!!keyProblem || uploading || !linked.length}>Grade remaining</button>
          <button title="Every question of every student, including those already graded" onClick={() => change(() => gradeAll(gradeOrder))} disabled={!!keyProblem || uploading || !linked.length}>Grade all</button>
          {toRecheck.length > 0 && <button title="Only questions that changed after they were graded" onClick={() => change(() => nextInQueue({ classes: gradeOrder, only: 'recheck' }))} disabled={!!keyProblem || uploading}>Recheck ({toRecheck.length})</button>}
          {toRecheck.length > 0 && <button title="Accept the points as they are, for key changes that don't affect grades" onClick={confirmAllRechecks} disabled={uploading}>Confirm all rechecks</button>}
          {markedCount > 0 && <button onClick={openMarked}>Marked PDFs ({markedCount})</button>}</div>
      </div>
    </div>}
    <div className="workbench">
      {!assignment && <h2>{[course, className].filter(Boolean).join(' › ') || 'Select a course'}</h2>}
      {held && <div className="banner"><p>{held.warning}</p><button onClick={confirmHeld}>Confirm</button><button onClick={() => attempt(() => loadAssignment(course, assignment))}>Discard</button></div>}
      {grading && q && <section className="grading" ref={gradingRef}>
        <div className="grade-top">
          <div className="grade-title"><h3>{grading.recheck.includes(q.id) ? 'Rechecking' : 'Grading'} {grading.student.student_id} {grading.student.name} — {q.id}{grading.pageMismatch && ' (full pages: page count differs from the key)'}</h3>
            {unsaved.length > 0 ? <span className="badge not-ready" title="Not in the gradebook yet">Not saved: {unsaved.join(', ')}</span> : <span className="badge done" title="Everything here is in the gradebook">Saved</span>}
            <label title="Turned in late. The late penalty is in Grade settings."><input type="checkbox" checked={!!grading.student.segment?.late} onChange={e => setLate(e.target.checked)} /> Late</label>
            {grading.recheck.length > 0 && <span className="badge warn">To recheck: {grading.recheck.join(', ')}</span>}
            <span className="tools" onMouseDown={e => e.preventDefault() /* keeps the cursor in the points box */}>{(['move', 'pen', 'erase'] as Tool[]).map(t => <button key={t} type="button" className={t === tool ? 'on' : ''} aria-pressed={t === tool} onClick={() => setTool(t)}>{t === 'move' ? 'Move' : t === 'pen' ? 'Pen' : 'Eraser'}</button>)}<button type="button" title={`${MOD}Z, or ${MAC ? '⇧⌘' : 'Ctrl+Shift+'}Z to redo`} disabled={!grading.undo.length} onClick={undoStroke}>Undo</button>
              <button type="button" className={linkMoves ? 'on' : ''} aria-pressed={linkMoves} title="Move and zoom the student's page and the key together" onClick={() => { setLinkMoves(!linkMoves); localStorage.setItem('linkMoves', linkMoves ? 'no' : 'yes'); }}>Link movement</button>
              <button type="button" className={fullPages ? 'on' : ''} aria-pressed={fullPages} title={grading.pageMismatch ? "Always on here: the page count differs from the key" : 'Show whole pages instead of just this question'} disabled={grading.pageMismatch} onClick={() => showQuestion(grading, grading.qIndex, !grading.showFull)}>Full pages</button></span></div>
          <form className="grade-bar" onSubmit={e => { e.preventDefault(); void saveAndNext(); }}>
            <label>{q.id} points (max {key.maxPoints[q.id] ?? 'not set'}) <input key={`${grading.className}/${grading.student.student_id}/${q.id}`} autoFocus onFocus={e => e.target.select()} inputMode="decimal" className={bad(notNumber)} value={grading.points[q.id] ?? ''} onChange={e => setPoints(q.id, e.target.value)} /></label><Why text={notNumber && 'Use a number like 7, 7.5 or .5'} />
            <button type="submit" className="primary" title="Save everything changed for this student, then go to the next question that needs grading (Enter)">Save &amp; next</button>
            <button type="button" title={`Save and stay here (${MOD}S)`} disabled={!unsaved.length} onClick={saveGrades}>Save</button>
            <button type="button" disabled={grading.qIndex === 0} onClick={() => showQuestion(grading, grading.qIndex - 1)}>Previous</button><button type="button" disabled={grading.qIndex === questions.length - 1} onClick={() => showQuestion(grading, grading.qIndex + 1)}>Next</button>
            <button type="button" onClick={() => change(async () => {})}>Close</button>{savedNote}
          </form>
          {grading.notice && <p className="notice">{grading.notice}</p>}
        </div>
        <GradingPages student={grading.studentViews} answer={grading.keyViews} linked={linkMoves} marking={{ tool, strokes: grading.strokes, onAdd: s => setStrokes(old => [...old, s]), onErase: gone => setStrokes(old => old.filter(s => !gone.includes(s))) }} />
      </section>}
      {assignment && !grading && keyOpen && hasKeyPdf && <section><h3>Key</h3>
        <div className="key-editor">
          <div>{keyImgs.map((img, i) => <div key={i}>{keyPages > 1 && <h4>Page {i + 1} of {keyPages}</h4>}<KeyPage image={img} page={i + 1} questions={questions} drawing={drawing} editing={adjusting} onDraw={r => drawRegion(i + 1, r)} onAdjust={r => adjustRegionOf(adjusting, r)} /></div>)}</div>
          <div className="key-list">
            <KeySetup key={`${course}/${assignment}`} questions={questions} maxPoints={key.maxPoints} onFill={fillTable} />
            <p>{drawing ? `Drag a box around ${drawing} on the key.` : adjusting ? `Drag ${adjusting}'s box to move it, or its edges to resize it.` : !questions.length ? 'This fills in a table with every question, ready for you to draw a box for each.' : ''}</p>
            {questions.length > 0 && <div className="key-table"><table>
              <thead><tr><th>Question</th><th>Page</th><th>Points</th><th>Region</th><th /></tr></thead>
              <tbody>{questions.map(x => <tr key={x.id} data-row={x.id} className={x.id === drawing || x.id === adjusting ? 'sel' : ''}><td>{x.id}</td><td>{x.page ?? '–'}</td>
                <td><input key={key.maxPoints[x.id]} aria-label={`Points for ${x.id}`} className={badPoints[x.id] ? 'bad' : key.maxPoints[x.id] === undefined ? 'needs' : ''} inputMode="decimal" defaultValue={key.maxPoints[x.id] ?? ''} onBlur={e => commitMax(x.id, e.currentTarget)} onKeyDown={e => { if (e.key !== 'Enter') return; const next = e.currentTarget.closest('tr')?.nextElementSibling?.querySelector('input'); if (next) next.focus(); else e.currentTarget.blur(); }} /><Why text={badPoints[x.id] && 'Not saved: use a number like 5 or 7.5'} /></td>
                <td><span className="tools"><button aria-label={`${isDrawn(x) ? 'Redraw' : 'Draw'} ${x.id}`} className={x.id === drawing ? 'on' : isDrawn(x) ? '' : 'needs'} onClick={() => startDrawing(x.id)}>{x.id === drawing ? 'Cancel' : isDrawn(x) ? 'Redraw' : 'Draw'}</button><button aria-label={`Edit region ${x.id}`} disabled={!isDrawn(x)} className={x.id === adjusting ? 'on' : ''} onClick={() => startAdjusting(x.id)}>{x.id === adjusting ? 'Done' : 'Edit region'}</button></span></td>
                <td><button aria-label={`Delete ${x.id}`} onClick={() => removeQuestion(x.id)}>Delete</button></td></tr>)}</tbody>
              <tfoot><tr><td>Total</td><td /><td>{totalMax}</td><td /><td /></tr></tfoot>
            </table></div>}
            {questions.length > 0 && <div className="bar-row"><button onClick={addQuestion}>+ Add question</button></div>}
          </div>
        </div>
      </section>}
    </div>
    </div>
    {dueEditing && selectedLinked && <DueDateDialog className={className} assignment={assignment} due={selectedLinked.due} onSave={saveDueDate} onClose={() => setDueEditing(false)} />}
    {askDefault && <DefaultWorkspaceDialog path={ws.default} chosen={ws.chosen} first={ws.first} onUse={openDefault} onPick={pickDefault} onClose={() => setAskDefault(false)} />}
    {formatFor && <GradeFormatDialog {...formatFor} taken={courses} onSave={saveFormat} onClose={() => setFormatFor(null)} />}
    {creating && <NewDialog kind={creating} pickCsv={pickCsv} taken={creating === 'class' ? classes : assignments} sections={creating === 'assignment' && inSections ? format.sections : []} onSave={create} onClose={() => setCreating(null)} />}
    {moving && format && <MoveDialog assignment={moving} current={format.assignments[moving]?.section ?? ''} sections={format.sections} onSave={moveTo} onClose={() => setMoving('')} />}
    {roster && <StudentsDialog className={className} {...roster} onSave={saveStudents} onClose={() => setRoster(null)} />}
  </div>;
}

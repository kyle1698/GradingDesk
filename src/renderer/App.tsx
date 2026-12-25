import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { loadPdf, renderPage, cropRegion, canvasToDataUrl } from './pdf';
import { parsePoints, computeRow } from '../core/gradebook';
import { validateRegion, overlappingRegions, missingKeyQuestions } from '../core/regions';
import type { Question, KeyDoc, GradeRow } from '../core/types';

declare global { interface Window { api: any } }
const api = () => (window as any).api;
const b64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer;

type Grading = { student: { student_id: string; name: string }; file: string; qIndex: number; points: Record<string, string>; showOriginal: boolean; studentImg: string; keyImg: string; fullImg: string; pageMismatch: boolean };

const Column = memo(function Column({ title, items, selected, onSelect, onCreate, onDelete, onRename, createLabel }: any) {
  const [draft, setDraft] = useState(''); const [editing, setEditing] = useState<string | null>(null);
  return <div style={{ flex: 1, border: '1px solid #ccc', padding: 8, minWidth: 180 }}>
    <h3 style={{ marginTop: 0 }}>{title}</h3>
    <ul style={{ listStyle: 'none', padding: 0 }}>{items.map((n: string) => <li key={n} style={{ background: n === selected ? '#dde' : 'transparent', padding: 4 }}>
      {editing === n ? <><input value={draft} onChange={e => setDraft(e.target.value)} /><button onClick={() => { onRename(n, draft); setEditing(null); }}>Save</button></> : <button onClick={() => onSelect(n)}>{n}</button>}
      <button onClick={() => onDelete(n)}>✕</button> <button onClick={() => { setEditing(n); setDraft(n); }}>Rename</button>
    </li>)}</ul>
    <input placeholder={createLabel} value={draft} onChange={e => setDraft(e.target.value)} />
    <button onClick={() => { if (draft.trim()) { onCreate(draft.trim()); setDraft(''); } }}>+ {createLabel}</button>
  </div>;
});

export default function App() {
  const [courses, setCourses] = useState<string[]>([]); const [assignments, setAssignments] = useState<string[]>([]); const [classes, setClasses] = useState<string[]>([]);
  const [course, setCourse] = useState(''); const [assignment, setAssignment] = useState(''); const [className, setClassName] = useState('');
  const [questions, setQuestions] = useState<Question[]>([]); const [key, setKey] = useState<KeyDoc>({ maxPoints: {} });
  const [students, setStudents] = useState<{ student_id: string; name: string }[]>([]);
  const [issues, setIssues] = useState<string[]>([]); const [templateImg, setTemplateImg] = useState(''); const [drawing, setDrawing] = useState<{ x0: number; y0: number } | null>(null);
  const [grading, setGrading] = useState<Grading | null>(null); const [dirty, setDirty] = useState(false);
  const [ws, setWs] = useState<{ path: string; default: string; recents: string[] }>({ path: '', default: '', recents: [] });
  const docCache = useRef(new Map<string, any>()); const pageCache = useRef(new Map<string, HTMLCanvasElement>());
  const note = useCallback((msgs: string[]) => setIssues(m => [...m, ...msgs]), []);
  const call = useCallback(async (channel: string, ...args: any[]) => {
    if (!api()?.invoke) { const m = 'preload not loaded — rebuild and restart with `npm start`'; note([m]); throw new Error(m); }
    try { return await api().invoke(channel, ...args); } catch (e: any) { note([e?.message ?? String(e)]); throw e; }
  }, [note]);

  const loadCourses = useCallback(async () => { try { setCourses(await call('course:list')); } catch {} }, [call]);
  const loadAssignments = useCallback(async (c: string) => { if (!c) { setAssignments([]); return; } try { setAssignments(await call('assignment:list', c)); } catch {} }, [call]);
  const loadClasses = useCallback(async (c: string) => { if (!c) { setClasses([]); return; } try { setClasses(await call('class:list', c)); } catch {} }, [call]);
  const loadWorkbench = useCallback(async (c: string, a: string, cl: string) => {
    if (!c || !a) return;
    try { const r = await call('assignment:read', c, a); setQuestions(r.template?.questions ?? []); setKey(r.key ?? { maxPoints: {} }); } catch {}
    if (cl) { try { const m = await call('manifest:read', c, cl); setStudents(m.entries); note(m.issues.map((i: any) => i.message)); } catch {} }
  }, [call, note]);

  useEffect(() => { (async () => { try { setWs(await call('workspace:current')); } catch {} await loadCourses(); })(); }, [call, loadCourses]);

  const clearSelection = () => { setCourse(''); setAssignment(''); setClassName(''); setGrading(null); setDirty(false); setQuestions([]); setStudents([]); setTemplateImg(''); };
  const guardDirty = () => !dirty || confirm('Discard unsaved points?');
  const switchWorkspace = async (fn: () => Promise<any>) => { if (!guardDirty()) return; try { const r = await fn(); if (r) { setWs(await call('workspace:current')); clearSelection(); await loadCourses(); } } catch {} };

  const selectCourse = async (c: string) => { if (!guardDirty()) return; setCourse(c); setAssignment(''); setClassName(''); setGrading(null); setDirty(false); await loadAssignments(c); };
  const selectAssignment = async (a: string) => { if (!guardDirty()) return; setAssignment(a); setClassName(''); setGrading(null); setDirty(false); await loadClasses(course); await loadWorkbench(course, a, ''); };
  const selectClass = async (cl: string) => { if (!guardDirty()) return; setClassName(cl); setGrading(null); setDirty(false); await loadWorkbench(course, assignment, cl); };

  const getDoc = async (kind: string, file: string) => {
    const k = `${course}/${assignment}/${className}/${kind}/${file}`;
    if (!docCache.current.has(k)) { const data = await call('pdf:read', course, assignment, file, kind === 'student' ? className : ''); docCache.current.set(k, await loadPdf(b64(data))); }
    return docCache.current.get(k);
  };
  const getPage = async (kind: string, file: string, page: number) => {
    const k = `${course}/${assignment}/${className}/${kind}/${file}#${page}`;
    if (!pageCache.current.has(k)) pageCache.current.set(k, await renderPage(await getDoc(kind, file), page));
    return pageCache.current.get(k)!;
  };
  const cropFor = async (kind: string, file: string, q: Question | undefined, pageMismatch: boolean) => {
    const page = await getPage(kind, file, q?.page ?? 1);
    return canvasToDataUrl(q && !pageMismatch ? cropRegion(page, q.region) : page);
  };

  async function startGrading(student: { student_id: string; name: string }, file: string) {
    if (!guardDirty()) return;
    const doc = await getDoc('student', file);
    const templatePages = questions.length ? Math.max(...questions.map(q => q.page)) : 1;
    const pageMismatch = doc.numPages !== templatePages;
    const q = questions[0];
    const keyDoc = await call('pdf:read', course, assignment, 'key.pdf', '').catch(() => null);
    if (keyDoc) docCache.current.set(`${course}/${assignment}/${className}/key/key.pdf`, await loadPdf(b64(keyDoc)));
    setGrading({ student, file, qIndex: 0, points: {}, showOriginal: false, studentImg: await cropFor('student', file, q, pageMismatch), keyImg: keyDoc && q && !pageMismatch ? await cropFor('key', 'key.pdf', q, false) : '', fullImg: canvasToDataUrl(await getPage('student', file, 1)), pageMismatch });
    setDirty(false);
  }
  async function navigate(dir: number) {
    if (!grading) return; const next = grading.qIndex + dir; if (next < 0 || next >= questions.length) return;
    const q = questions[next];
    setGrading({ ...grading, qIndex: next, studentImg: await cropFor('student', grading.file, q, grading.pageMismatch), keyImg: grading.pageMismatch ? '' : await cropFor('key', 'key.pdf', q, false).catch(() => ''), fullImg: canvasToDataUrl(await getPage('student', grading.file, q.page)) });
  }
  async function confirmGrades() {
    if (!grading) return;
    const row = computeRow(grading.student.student_id, grading.student.name, grading.points, questions, key);
    await call('gradebook:save', course, assignment, className, [row], questions, key, students.map(s => s.student_id));
    setDirty(false); note([`Saved grades for ${grading.student.student_id}`]);
  }
  async function uploadPdf(kind: 'template.pdf' | 'key.pdf') {
    const files = await call('fs:pick-files', [{ name: 'PDF', extensions: ['pdf'] }]); if (!files?.length) return;
    await call('pdf:copy', files[0], course, assignment, kind);
    docCache.current.delete(`${course}/${assignment}/${className}/${kind === 'template.pdf' ? 'template' : 'key'}/${kind}`);
    if (kind === 'template.pdf') setTemplateImg(canvasToDataUrl(await getPage('template', kind, 1)));
    else { const doc = await getDoc('key', kind); note(missingKeyQuestions(questions, doc.numPages)); }
  }
  const q = grading ? questions[grading.qIndex] : null;
  return <div style={{ fontFamily: 'sans-serif', padding: 16 }}>
    <h1>gradingApp</h1>
    <div>Workspace: {ws.path} <button onClick={() => switchWorkspace(() => call('workspace:open'))}>Open workspace</button> <button onClick={() => switchWorkspace(() => call('workspace:new'))}>New workspace</button> <button onClick={() => switchWorkspace(() => call('workspace:reset'))}>Reset to default</button>
      {ws.recents.map(r => <button key={r} onClick={() => switchWorkspace(() => call('workspace:recent', r))}>{r}</button>)}</div>
    <div style={{ display: 'flex', gap: 12, margin: '12px 0' }}>
      <Column title="Courses" items={courses} selected={course} onSelect={selectCourse} onCreate={async (n: string) => { await call('course:create', n).catch(() => {}); await loadCourses(); }} onDelete={async (n: string) => { if (confirm(`Delete course ${n} to trash?`)) { await call('course:delete', n).catch(() => {}); if (n === course) clearSelection(); await loadCourses(); } }} onRename={async (o: string, n: string) => { await call('course:rename', o, n).catch(() => {}); if (o === course) setCourse(n); await loadCourses(); }} createLabel="course" />
      <Column title="Assignments" items={assignments} selected={assignment} onSelect={selectAssignment} onCreate={async (n: string) => { await call('assignment:create', course, n).catch(() => {}); await loadAssignments(course); }} onDelete={async (n: string) => { if (confirm(`Delete assignment ${n} to trash?`)) { await call('assignment:delete', course, n).catch(() => {}); if (n === assignment) { setAssignment(''); setGrading(null); } await loadAssignments(course); } }} onRename={async (o: string, n: string) => { await call('assignment:rename', course, o, n).catch(() => {}); if (o === assignment) setAssignment(n); await loadAssignments(course); }} createLabel="assignment" />
      <Column title="Classes" items={classes} selected={className} onSelect={selectClass} onCreate={async (n: string) => { await call('class:create', course, n).catch(() => {}); await loadClasses(course); }} onDelete={async (n: string) => { if (confirm(`Delete class ${n} (manifest + PDFs + gradebooks) to trash?`)) { await call('class:delete', course, n).catch(() => {}); if (n === className) { setClassName(''); setGrading(null); } await loadClasses(course); } }} onRename={async (o: string, n: string) => { await call('class:rename', course, o, n).catch(() => {}); if (o === className) setClassName(n); await loadClasses(course); }} createLabel="class" />
    </div>
    <h2>Workbench {course && <span>› {course} {assignment && <>› {assignment} {className && <>› {className}</>}</>}</span>}</h2>
    <section><h3>Template &amp; key</h3>
      <button onClick={() => uploadPdf('template.pdf')}>Upload template PDF</button> <button onClick={() => uploadPdf('key.pdf')}>Upload key PDF</button>
      <button onClick={async () => { await call('template:save', course, assignment, questions).catch(() => {}); await call('key:save', course, assignment, key).catch(() => {}); note(['Template and key saved.']); }}>Save template.json / key.json</button>
      {templateImg && <div onMouseDown={e => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setDrawing({ x0: (e.clientX - r.left) / r.width, y0: (e.clientY - r.top) / r.height }); }} onMouseUp={e => { if (!drawing) return; const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); const region = { x: Math.min(drawing.x0, (e.clientX - r.left) / r.width), y: Math.min(drawing.y0, (e.clientY - r.top) / r.height), width: Math.abs((e.clientX - r.left) / r.width - drawing.x0), height: Math.abs((e.clientY - r.top) / r.height - drawing.y0) }; const err = validateRegion(region); if (err) { note([err]); return; } const nq: Question = { id: `q${questions.length + 1}`, page: 1, region }; setQuestions(qs => [...qs, nq]); setKey(k => ({ ...k, maxPoints: { ...k.maxPoints, [nq.id]: 10 } })); note(overlappingRegions([...questions, nq])); setDrawing(null); }} style={{ width: 400, cursor: 'crosshair' }}><img src={templateImg} style={{ width: '100%' }} alt="template page" /></div>}
      <ul>{questions.map(qq => <li key={qq.id}>{qq.id} page {qq.page} max <input type="number" value={key.maxPoints[qq.id] ?? ''} onChange={e => setKey(k => ({ ...k, maxPoints: { ...k.maxPoints, [qq.id]: Number(e.target.value) } }))} /></li>)}</ul>
    </section>
    <section><h3>Grade</h3>
      <input type="file" accept=".csv" onChange={async e => { const f = e.target.files?.[0]; if (!f) return; const r = await call('manifest:import', course, className, await f.text()).catch(() => null); if (r) { setStudents(r.entries); note(r.issues.map((i: any) => i.message)); } }} />
      <p>Students: {students.map(s => s.student_id).join(', ')}</p>
      {students.map(s => <button key={s.student_id} onClick={async () => { const files = await call('pdf:list', course, assignment, className).catch(() => []); const f = files.find((x: string) => x.replace(/\.pdf$/i, '').toLowerCase() === s.student_id.toLowerCase()); f ? startGrading(s, f) : note([`No PDF for ${s.student_id}`]); }}>{s.student_id} {s.name}</button>)}
    </section>
    {grading && q && <section><h3>Grading {grading.student.student_id} — {q.id} {grading.pageMismatch && '(full-page: page count mismatch)'}</h3>
      <button onClick={() => setGrading({ ...grading, showOriginal: !grading.showOriginal })}>Show original</button>
      <button onClick={() => navigate(-1)}>Previous</button><button onClick={() => navigate(1)}>Next</button>
      {grading.showOriginal ? <img src={grading.fullImg} style={{ maxWidth: 600 }} alt="full page" /> : <><div style={{ display: 'flex', gap: 16 }}><div><h4>Student</h4><img src={grading.studentImg} style={{ maxWidth: 400 }} alt="student crop" /></div><div><h4>Key</h4>{grading.keyImg ? <img src={grading.keyImg} style={{ maxWidth: 400 }} alt="key crop" /> : <p>No key crop</p>}</div></div>
      <label>Points (max {key.maxPoints[q.id] ?? ''}) <input value={grading.points[q.id] ?? ''} onChange={e => { if (e.target.value !== '' && parsePoints(e.target.value) === null) { note([`Invalid points: ${e.target.value} (decimals, dot only, no negatives)`]); return; } setGrading({ ...grading, points: { ...grading.points, [q.id]: e.target.value } }); setDirty(true); }} /></label></>}
      <button onClick={confirmGrades}>Confirm &amp; save</button>
    </section>}
    <section><h3>Compile</h3><button onClick={async () => { const r = await call('compile:course', course).catch(() => null); if (r) note(r.issues.map((i: any) => i.message)); }}>Regenerate course gradebook.csv</button></section>
    <ul>{issues.map((i, idx) => <li key={idx}>{i}</li>)}</ul>
  </div>;
}

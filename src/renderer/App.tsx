import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { loadPdf, renderPage, cropRegion, canvasToDataUrl } from './pdf';
import { parsePoints } from '../core/gradebook';
import { validateRegion, overlappingRegions, missingKeyQuestions } from '../core/regions';
import type { Question, KeyDoc } from '../core/types';
import './styles.css';
declare global { interface Window { api: any } }
const api = () => (window as any).api;
const b64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer;
type Grading = { student: { student_id: string; name: string }; className: string; file: string; qIndex: number; points: Record<string, string>; showOriginal: boolean; studentImg: string; keyImg: string; fullImg: string; pageMismatch: boolean };
const MIN = 160;
function fitWidths(raw: number[], avail: number): number[] {
  // First two columns keep their stored widths (clamped to [MIN, avail - 2*MIN]
  // so the other two can still hit the floor); the last column is the
  // remainder, so it absorbs all surplus and gives up width first on shrink.
  // Always returns exactly 3 finite widths; equal-thirds fallback only if
  // avail < 3*MIN (the dynamic window minimum should prevent this).
  if (avail < 3 * MIN) return [avail / 3, avail / 3, avail / 3];
  const num = (v: any) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : Math.floor(avail / 3); };
  const w0 = Math.min(Math.max(MIN, num(raw?.[0])), avail - 2 * MIN);
  const w1 = Math.min(Math.max(MIN, num(raw?.[1])), avail - w0 - MIN);
  return [w0, w1, avail - w0 - w1];
}
const Column = memo(function Column({ title, items, selected, onSelect, onCreate, onDelete, onRename, createLabel, extra, width, colRef, disabled, badges, removeLabel, onRemove, hideCreate, greyed, bulk, onRowClick, rowAction }: any) {
  const [draft, setDraft] = useState(''); const [editing, setEditing] = useState<string | null>(null); const [editDraft, setEditDraft] = useState(''); const [menu, setMenu] = useState<{ name: string; x: number; y: number } | null>(null);
  const commitRename = (n: string) => { if (editDraft.trim() && editDraft.trim() !== n) onRename(n, editDraft.trim()); setEditing(null); setMenu(null); };
  return <div className="nav-col" ref={colRef} style={{ flex: `0 0 ${width}px` }}>
    <div className="col-head">{title} <span className="badge">{items.length}</span></div>
    <ul className="col-list">{items.map((n: string) => <li key={n} className={`${n === selected ? 'sel' : ''}${greyed?.has(n) ? ' greyed' : ''}${bulk?.has(n) ? ' bulk' : ''}`}>
      {editing === n ? <input autoFocus value={editDraft} onChange={e => setEditDraft(e.target.value)} onBlur={() => commitRename(n)} onKeyDown={e => { if (e.key === 'Enter') commitRename(n); if (e.key === 'Escape') setEditing(null); }} /> : <button className="row-btn" onClick={e => onRowClick ? onRowClick(n, e) : onSelect(n)} onDoubleClick={() => { setEditing(n); setEditDraft(n); }}>{n}{badges?.[n] != null && <span className="badge">{badges[n]} graded</span>}</button>}
      {rowAction?.(n) && <button className={`icon-btn ${rowAction(n).className ?? ''}`} aria-label={`${rowAction(n).label} ${n}`} onClick={() => rowAction(n).onClick(n)}>{rowAction(n).label}</button>}
      {removeLabel && <button className="icon-btn" aria-label={`Remove ${n}`} onClick={() => onRemove(n)}>{removeLabel}</button>}
      <button className="icon-btn" aria-label={`${title} actions for ${n}`} onClick={e => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(m => m?.name === n ? null : { name: n, x: r.left, y: r.bottom + 2 }); }}>⋯</button>
    </li>)}</ul>
    {menu && <><div className="menu" style={{ left: menu.x, top: menu.y }}><button onClick={() => { setEditing(menu.name); setEditDraft(menu.name); setMenu(null); }}>Rename</button><button onClick={() => { setMenu(null); onDelete(menu.name); }}>Delete</button></div><div style={{ position: 'fixed', inset: 0, zIndex: 9 }} onClick={() => setMenu(null)} /></>}
    <footer className="col-footer">{!hideCreate && <><input placeholder={createLabel} value={draft} disabled={disabled} onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && draft.trim() && !disabled) { onCreate(draft.trim()); setDraft(''); } }} />
    <button disabled={disabled} onClick={() => { if (draft.trim()) { onCreate(draft.trim()); setDraft(''); } }}>+ New</button></>}{extra}</footer>
  </div>;
});
export default function App() {
  const [courses, setCourses] = useState<string[]>([]); const [assignments, setAssignments] = useState<string[]>([]); const [allClasses, setAllClasses] = useState<string[]>([]);
  const [course, setCourse] = useState(''); const [assignment, setAssignment] = useState(''); const [className, setClassName] = useState('');
  const [questions, setQuestions] = useState<Question[]>([]); const [key, setKey] = useState<KeyDoc>({ maxPoints: {} });
  const [students, setStudents] = useState<{ student_id: string; name: string }[]>([]); const [studentTags, setStudentTags] = useState<Record<string, string>>({}); const [issues, setIssues] = useState<string[]>([]);
  const [templateImg, setTemplateImg] = useState(''); const [keyImgPreview, setKeyImgPreview] = useState(''); const [drawing, setDrawing] = useState<{ x0: number; y0: number } | null>(null);
  const [grading, setGrading] = useState<Grading | null>(null); const [ws, setWs] = useState<{ path: string; default: string; recents: string[] }>({ path: '', default: '', recents: [] });
  const [linked, setLinked] = useState<{ name: string; gradedCount: number }[]>([]); const [hasTemplatePdf, setHasTemplatePdf] = useState(false); const [hasKeyPdf, setHasKeyPdf] = useState(false); const [gradedCount, setGradedCount] = useState(0);
  const [bulk, setBulk] = useState<Set<string>>(new Set()); const lastClassIdx = useRef(-1);
  const [saveState, setSaveState] = useState(''); const [held, setHeld] = useState<{ questions: Question[]; key: KeyDoc } | null>(null); const [recentsOpen, setRecentsOpen] = useState(false); const [addClassOpen, setAddClassOpen] = useState(false);
  const navRef = useRef<HTMLDivElement>(null); const colRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [layout, setLayout] = useState(() => { try { const l = JSON.parse(localStorage.getItem('GradeDesk.layout') ?? '{}'); return { navHeight: Math.min(Math.max(160, Number(l?.navHeight) || 280), Math.floor(window.innerHeight / 2)), colWidths: fitWidths(l?.colWidths ?? [], window.innerWidth - 10) }; } catch { return { navHeight: 280, colWidths: fitWidths([], window.innerWidth - 10) }; } });
  const saveLayout = useCallback((l: any) => { const c = { navHeight: Math.min(Math.max(160, Number(l.navHeight) || 280), Math.floor(window.innerHeight / 2)), colWidths: fitWidths(l.colWidths ?? [], (navRef.current?.clientWidth ?? window.innerWidth) - 10) }; setLayout(c); localStorage.setItem('GradeDesk.layout', JSON.stringify(c)); }, []);
  const layoutRef = useRef(layout); layoutRef.current = layout;
  const lastMinWidth = useRef(500); const resizeTimer = useRef<any>(null);
  const enforceMinWidth = useCallback((widths: number[]) => { const required = Math.ceil(widths[0] + widths[1] + MIN + 10); if (required > lastMinWidth.current) { lastMinWidth.current = required; api()?.invoke('window:set-min-width', required).catch(() => {}); } }, []);
  useEffect(() => { enforceMinWidth(layout.colWidths); }, [layout.colWidths, enforceMinWidth]);
  useEffect(() => { const onResize = () => { setLayout(prev => { const fitted = fitWidths(prev.colWidths, (navRef.current?.clientWidth ?? window.innerWidth) - 10); enforceMinWidth(fitted); return { ...prev, colWidths: fitted }; }); clearTimeout(resizeTimer.current); resizeTimer.current = setTimeout(() => saveLayout({ navHeight: layoutRef.current.navHeight, colWidths: layoutRef.current.colWidths }), 300); }; window.addEventListener('resize', onResize); return () => { window.removeEventListener('resize', onResize); clearTimeout(resizeTimer.current); }; }, [saveLayout, enforceMinWidth]);
  const startNavDrag = (e: React.MouseEvent) => { e.preventDefault(); const startY = e.clientY, startH = layout.navHeight; const move = (ev: MouseEvent) => { if (navRef.current) navRef.current.style.height = `${Math.min(Math.max(160, Math.floor(window.innerHeight / 2)), Math.max(160, startH + ev.clientY - startY))}px`; }; const up = (ev: MouseEvent) => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); saveLayout({ ...layout, navHeight: startH + ev.clientY - startY }); }; window.addEventListener('mousemove', move); window.addEventListener('mouseup', up); };
  const startColDrag = (idx: number) => (e: React.MouseEvent) => { e.preventDefault(); const startX = e.clientX; const startWidths = fitWidths(layout.colWidths, (navRef.current?.clientWidth ?? window.innerWidth) - 10); const left0 = startWidths[idx], right0 = startWidths[idx + 1]; const avail = (navRef.current?.clientWidth ?? window.innerWidth) - 10; const others = startWidths.reduce((a, b) => a + b, 0) - left0 - right0; const budget = avail - others - MIN; // max either neighbour may reach without pushing the other below MIN or the sum over avail
    const apply = (d: number) => { if (avail < 3 * MIN) return startWidths; const cd = Math.max(Math.max(MIN - left0, right0 - budget), Math.min(right0 - MIN, budget - left0, d)); const widths = [...startWidths]; widths[idx] = left0 + cd; widths[idx + 1] = right0 - cd; if (colRefs.current[idx]) colRefs.current[idx]!.style.flex = `0 0 ${widths[idx]}px`; if (colRefs.current[idx + 1]) colRefs.current[idx + 1]!.style.flex = `0 0 ${widths[idx + 1]}px`; return widths; }; const move = (ev: MouseEvent) => apply(ev.clientX - startX); const up = (ev: MouseEvent) => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); saveLayout({ ...layout, colWidths: apply(ev.clientX - startX) }); }; window.addEventListener('mousemove', move); window.addEventListener('mouseup', up); };
  const docCache = useRef(new Map<string, any>()); const pageCache = useRef(new Map<string, HTMLCanvasElement>());
  const note = useCallback((msgs: string[]) => setIssues(m => [...m, ...msgs]), []);
  const call = useCallback(async (channel: string, ...args: any[]) => { if (!api()?.invoke) { const m = 'preload not loaded — rebuild and restart with `npm start`'; note([m]); throw new Error(m); } try { return await api().invoke(channel, ...args); } catch (e: any) { note([e?.message ?? String(e)]); throw e; } }, [note]);
  const loadCourses = useCallback(async () => { try { setCourses(await call('course:list')); } catch {} }, [call]);
  const loadAssignments = useCallback(async (c: string) => { if (!c) { setAssignments([]); return; } try { setAssignments(await call('assignment:list', c)); } catch {} }, [call]);
  const loadClasses = useCallback(async (c: string) => { if (!c) { setAllClasses([]); return; } try { setAllClasses((await call('class:list', c)).map((x: any) => x.name)); } catch {} }, [call]);
  const loadLinked = useCallback(async (c: string, a: string) => { if (!c || !a) { setLinked([]); return; } try { setLinked(await call('assignment:linked', c, a)); } catch {} }, [call]);
  const loadInitial = useCallback(async () => { try { setWs(await call('workspace:current')); setCourses(await call('course:list')); } catch {} }, [call]);
  const getDoc = async (kind: string, file: string, cls = className) => { const k = `${course}/${assignment}/${cls}/${kind}/${file}`; if (!docCache.current.has(k)) { const data = await call('pdf:read', course, assignment, file, kind === 'student' ? cls : ''); docCache.current.set(k, await loadPdf(b64(data))); } return docCache.current.get(k); };
  const getPage = async (kind: string, file: string, page: number, cls = className) => { const k = `${course}/${assignment}/${cls}/${kind}/${file}#${page}`; if (!pageCache.current.has(k)) pageCache.current.set(k, await renderPage(await getDoc(kind, file, cls), page)); return pageCache.current.get(k)!; };
  const cropFor = async (kind: string, file: string, q: Question | undefined, pageMismatch: boolean, cls = className) => { const page = await getPage(kind, file, q?.page ?? 1, cls); return canvasToDataUrl(q && !pageMismatch ? cropRegion(page, q.region) : page); };
  const loadWorkbench = useCallback(async (c: string, a: string, cl: string) => {
    if (!c || !a) return;
    let hasT = false, hasK = false;
    try { const r = await call('assignment:read', c, a); setQuestions(r.template?.questions ?? []); setKey(r.key ?? { maxPoints: {} }); hasT = !!r.hasTemplatePdf; hasK = !!r.hasKeyPdf; setHasTemplatePdf(hasT); setHasKeyPdf(hasK); setGradedCount(r.gradedCount ?? 0); } catch {}
    try { await loadLinked(c, a); } catch {}
    if (cl) {
      try {
        const m = await call('manifest:read', c, cl); setStudents(m.entries); note(m.issues.map((i: any) => i.message));
        const files = await call('pdf:list', c, a, cl).catch(() => []);
        const tags: Record<string, string> = {};
        for (const s of m.entries) {
          const seg = await call('grade:read', c, a, cl, s.student_id).catch(() => null);
          if (!seg?.present) tags[s.student_id] = 'N/A';
          else tags[s.student_id] = files.some((x: string) => x.replace(/\.pdf$/i, '').toLowerCase() === s.student_id.toLowerCase()) ? 'Ready' : 'Missing';
        }
        setStudentTags(tags);
      } catch {}
    } else { setStudents([]); setStudentTags({}); }
    // previews via cache (best effort)
    try { if (hasT) setTemplateImg(canvasToDataUrl(await getPage('template', 'template.pdf', 1))); } catch {}
    try { if (hasK) setKeyImgPreview(canvasToDataUrl(await getPage('key', 'key.pdf', 1))); } catch {}
  }, [call, note, loadLinked]);
  useEffect(() => { loadInitial(); }, [loadInitial]);
  // autosave: serialized, debounced
  const saveQueue = useRef<Promise<void>>(Promise.resolve()); const saveTimer = useRef<any>(null);
  const autosave = useCallback((qs: Question[], k: KeyDoc) => {
    if (!course || !assignment) return;
    setSaveState('Saving…');
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveQueue.current = saveQueue.current.then(async () => {
        try { await call('template:save', course, assignment, qs, k); setSaveState('Saved'); }
        catch (e: any) { if (String(e.message).includes('will reset all grades')) { setHeld({ questions: qs, key: k }); setSaveState('Held — confirm reset'); } else setSaveState('Save failed'); }
      }).catch(() => { setSaveState('Save failed'); });
    }, 300);
  }, [call, course, assignment]);
  const clearSelection = () => { setCourse(''); setAssignment(''); setClassName(''); setGrading(null); setQuestions([]); setStudents([]); setStudentTags({}); setTemplateImg(''); setKeyImgPreview(''); setBulk(new Set()); lastClassIdx.current = -1; };
  const switchWorkspace = async (fn: () => Promise<any>) => { try { const r = await fn(); if (r) { clearSelection(); await loadInitial(); } } catch {} };
  const selectCourse = async (c: string) => { setCourse(c); setAssignment(''); setClassName(''); setGrading(null); setBulk(new Set()); lastClassIdx.current = -1; await loadAssignments(c); await loadClasses(c); };
  const selectAssignment = async (a: string) => { setAssignment(a); setGrading(null); setBulk(new Set()); lastClassIdx.current = -1; await loadClasses(course); await loadWorkbench(course, a, className); };
  const selectClass = async (cl: string) => { setClassName(cl); setGrading(null); await loadWorkbench(course, assignment, cl); };
  const classRowClick = (cl: string, e: React.MouseEvent) => {
    const idx = allClasses.indexOf(cl);
    if (e.metaKey || e.ctrlKey) { setBulk(prev => { const n = new Set(prev); n.has(cl) ? n.delete(cl) : n.add(cl); return n; }); lastClassIdx.current = idx; return; }
    if (e.shiftKey && lastClassIdx.current >= 0) { const [a, b] = [Math.min(lastClassIdx.current, idx), Math.max(lastClassIdx.current, idx)]; setBulk(new Set(allClasses.slice(a, b + 1))); return; }
    lastClassIdx.current = idx; selectClass(cl);
  };
  const linkClass = async (cl: string) => { await call('assignment:link', course, assignment, cl).catch(() => {}); await loadLinked(course, assignment); };
  const unlinkClass = async (cl: string) => { await call('assignment:unlink', course, assignment, cl).catch(() => {}); await loadLinked(course, assignment); };
  const bulkLink = async () => { const targets = [...bulk].filter(c => !linked.some(l => l.name === c)); for (const c of targets) await call('assignment:link', course, assignment, c).catch(() => {}); setBulk(new Set()); await loadLinked(course, assignment); };
  const bulkUnlink = async () => {
    const targets = [...bulk].filter(c => linked.some(l => l.name === c)); if (!targets.length) return;
    let pdfs = 0, graded = 0; for (const c of targets) { const files = await call('pdf:list', course, assignment, c).catch(() => []); pdfs += files.filter((f: string) => /\.pdf$/i.test(f)).length; graded += linked.find(l => l.name === c)?.gradedCount ?? 0; }
    if (!confirm(`Unlink ${targets.length} class(es): ${targets.join(', ')}? This will trash ${pdfs} student PDF(s) and remove ${graded} graded student(s).`)) return;
    for (const c of targets) await call('assignment:unlink', course, assignment, c).catch(() => {});
    setBulk(new Set()); await loadLinked(course, assignment);
  };
  const importCsv = async () => {
    if (!className) return; const files = await call('fs:pick-files', [{ name: 'CSV', extensions: ['csv'] }]).catch(() => []); if (!files?.length) return;
    const text = await call('fs:read-text', files[0]); const preview = await call('manifest:preview', course, className, text);
    const diff = `Import into ${className}?\nAdded: ${preview.added.join(', ') || 'none'}\nRemoved: ${preview.removed.join(', ') || 'none'}\nRenamed: ${preview.renamed.map((r: any) => `${r.student_id}: ${r.oldName} → ${r.newName}`).join(', ') || 'none'}${preview.issues?.length ? `\nIssues: ${preview.issues.map((i: any) => i.message).join('; ')}` : ''}`;
    if (!confirm(diff)) return;
    await call('manifest:replace', course, className, text).catch(() => {}); await loadClasses(course); await loadWorkbench(course, assignment, className);
  };
  async function startGrading(student: { student_id: string; name: string }, file: string, cls: string, qIndex = 0) {
    const doc = await getDoc('student', file, cls);
    const templatePages = questions.length ? Math.max(...questions.map(q => q.page)) : 1;
    const pageMismatch = doc.numPages !== templatePages;
    const q = questions[qIndex];
    const keyDoc = await call('pdf:read', course, assignment, 'key.pdf', '').catch(() => null);
    if (keyDoc) docCache.current.set(`${course}/${assignment}/${cls}/key/key.pdf`, await loadPdf(b64(keyDoc)));
    const seg = await call('grade:read', course, assignment, cls, student.student_id).catch(() => null);
    if (seg && !seg.present) { note([`${student.student_id} is not present (N/A) for ${assignment}`]); return; }
    setGrading({ student, className: cls, file, qIndex, points: seg?.points ?? {}, showOriginal: false, studentImg: await cropFor('student', file, q, pageMismatch, cls), keyImg: keyDoc && q && !pageMismatch ? await cropFor('key', 'key.pdf', q, false, cls) : '', fullImg: canvasToDataUrl(await getPage('student', file, 1, cls)), pageMismatch });
  }
  async function navigate(dir: number) { if (!grading) return; const next = grading.qIndex + dir; if (next < 0 || next >= questions.length) return; const q = questions[next]; setGrading({ ...grading, qIndex: next, studentImg: await cropFor('student', grading.file, q, grading.pageMismatch, grading.className), keyImg: grading.pageMismatch ? '' : await cropFor('key', 'key.pdf', q, false, grading.className).catch(() => ''), fullImg: canvasToDataUrl(await getPage('student', grading.file, q.page, grading.className)) }); }
  async function confirmGrades() {
    if (!grading) return;
    await call('grade:save', course, assignment, grading.className, grading.student.student_id, grading.points);
    note([`Saved grades for ${grading.student.student_id}`]);
    // advance: next empty question, then student, then class — handled by queue recompute on next Grade click; here move to next empty question if any
    const nextEmpty = questions.findIndex((_, i) => (grading.points[questions[i].id] ?? '') === '');
    if (nextEmpty >= 0) { const q = questions[nextEmpty]; setGrading({ ...grading, qIndex: nextEmpty, studentImg: await cropFor('student', grading.file, q, grading.pageMismatch, grading.className), keyImg: grading.pageMismatch ? '' : await cropFor('key', 'key.pdf', q, false, grading.className).catch(() => ''), fullImg: canvasToDataUrl(await getPage('student', grading.file, q.page, grading.className)) }); }
    else setGrading(null);
  }
  async function uploadPdf(kind: 'template.pdf' | 'key.pdf') {
    const files = await call('fs:pick-files', [{ name: 'PDF', extensions: ['pdf'] }]); if (!files?.length) return;
    if (kind === 'template.pdf' && questions.length) { const keep = confirm('Regions exist. Keep regions? (Cancel = clear regions)'); if (!keep) { const qs: Question[] = []; setQuestions(qs); setKey({ maxPoints: {} }); autosave(qs, { maxPoints: {} }); } }
    await call('pdf:copy', files[0], course, assignment, kind);
    docCache.current.delete(`${course}/${assignment}/${className}/${kind === 'template.pdf' ? 'template' : 'key'}/${kind}`);
    if (kind === 'template.pdf') { setHasTemplatePdf(true); setTemplateImg(canvasToDataUrl(await getPage('template', kind, 1))); }
    else { setHasKeyPdf(true); const doc = await getDoc('key', kind); note(missingKeyQuestions(questions, doc.numPages)); setKeyImgPreview(canvasToDataUrl(await getPage('key', kind, 1))); }
  }
  const nextFreeId = () => { let i = 1; while (questions.some(q => q.id === `q${i}`)) i++; return `q${i}`; };
  const addRegion = (region: any) => { const err = validateRegion(region); if (err) { note([err]); return; } const nq: Question = { id: nextFreeId(), page: 1, region }; const nqs = [...questions, nq]; const nk = { ...key, maxPoints: { ...key.maxPoints, [nq.id]: 10 } }; setQuestions(nqs); setKey(nk); note(overlappingRegions(nqs)); autosave(nqs, nk); };
  const removeQuestion = (id: string) => { const nqs = questions.filter(q => q.id !== id); const nk = { ...key, maxPoints: Object.fromEntries(Object.entries(key.maxPoints).filter(([k]) => k !== id)) }; setQuestions(nqs); setKey(nk); autosave(nqs, nk); };
  const setMax = (id: string, v: string) => { const nk = { ...key, maxPoints: { ...key.maxPoints, [id]: v === '' ? 0 : Number(v) } }; setKey(nk); autosave(questions, nk); };
  const removeClass = async (n: string) => {
    const info = linked.find(l => l.name === n); const files = await call('pdf:list', course, assignment, n).catch(() => []); const pdfCount = files.filter((f: string) => /\.pdf$/i.test(f)).length;
    if (info?.gradedCount) { if (!confirm(`Remove ${n}? This will delete ${info.gradedCount} graded student(s).`)) return; }
    else if (pdfCount) { if (!confirm(`Remove ${n}? This will trash ${pdfCount} student PDF(s).`)) return; }
    await call('assignment:unlink', course, assignment, n).catch(() => {}); await loadLinked(course, assignment);
  };
  const startQueue = async () => {
    const classesToCheck = className ? [className] : linked.map(l => l.name);
    if (!classesToCheck.length) { note(['No linked classes.']); return; }
    for (const cls of classesToCheck) {
      const m = await call('manifest:read', course, cls).catch(() => ({ entries: [] }));
      const files = await call('pdf:list', course, assignment, cls).catch(() => []);
      for (const s of m.entries) {
        const f = files.find((x: string) => x.replace(/\.pdf$/i, '').toLowerCase() === s.student_id.toLowerCase());
        if (!f) continue; // Missing tagged in list; queue skips
        const seg = await call('grade:read', course, assignment, cls, s.student_id).catch(() => null);
        if (!seg?.present) continue; // N/A / orphaned excluded
        const idx = questions.findIndex(q => (seg.points[q.id] ?? '') === '');
        if (idx >= 0) { await startGrading(s, f, cls, idx); return; }
      }
    }
    note(['All graded — queue complete.']);
  };
  const q = grading ? questions[grading.qIndex] : null;
  const totalMax = questions.reduce((s, qq) => s + (key.maxPoints[qq.id] ?? 0), 0);
  const missingMax = questions.filter(qq => !(qq.id in key.maxPoints)).length;
  const linkedNames = new Set(linked.map(l => l.name));
  const greyed = assignment ? new Set(allClasses.filter(c => !linkedNames.has(c))) : new Set<string>();
  const bulkLinkCount = [...bulk].filter(c => !linkedNames.has(c)).length;
  const bulkUnlinkCount = [...bulk].filter(c => linkedNames.has(c)).length;
  const badges: Record<string, number> = Object.fromEntries(linked.map(l => [l.name, l.gradedCount]));
  return <div className="app">
    <header><h1>GradeDesk</h1>
    <span className="ws">Workspace: {ws.path}</span> <button onClick={() => switchWorkspace(() => call('workspace:open'))}>Open workspace</button> <button onClick={() => switchWorkspace(() => call('workspace:new'))}>New workspace</button> <button onClick={() => switchWorkspace(() => call('workspace:reset'))}>Reset to default</button> <button onClick={() => saveLayout({ navHeight: 280, colWidths: [] })}>Reset layout</button>
      <div style={{ position: 'relative' }}><button onClick={() => setRecentsOpen(o => !o)}>Recent ▾</button>
      {recentsOpen && <><div className="menu" style={{ right: 0, top: 30, position: 'absolute' }}>{ws.recents.map(r => <button key={r} onClick={() => { setRecentsOpen(false); if (r !== ws.path) switchWorkspace(() => call('workspace:recent', r)); }}>{r === ws.path ? '✓ ' : ''}{r}</button>)}</div><div style={{ position: 'fixed', inset: 0, zIndex: 9 }} onClick={() => setRecentsOpen(false)} /></>}</div>
    </header>
    <div className="navigator" ref={navRef} style={{ height: layout.navHeight }}>
      <Column colRef={(el: HTMLDivElement | null) => { colRefs.current[0] = el; }} title="Courses" items={courses} selected={course} onSelect={selectCourse} onCreate={async (n: string) => { await call('course:create', n).catch(() => {}); await loadCourses(); }} onDelete={async (n: string) => { if (confirm(`Delete course ${n} to trash?`)) { await call('course:delete', n).catch(() => {}); if (n === course) clearSelection(); await loadCourses(); } }} onRename={async (o: string, n: string) => { await call('course:rename', o, n).catch(() => {}); if (o === course) setCourse(n); await loadCourses(); }} createLabel="course" width={layout.colWidths[0]} />
      <div className="col-handle" onMouseDown={startColDrag(0)} />
      <Column disabled={!course} colRef={(el: HTMLDivElement | null) => { colRefs.current[1] = el; }} title="Classes" items={allClasses} selected={className} onSelect={selectClass} onRowClick={classRowClick} greyed={greyed} bulk={bulk} rowAction={assignment ? (n: string) => linkedNames.has(n) ? { label: '✕', onClick: unlinkClass } : { label: '+', className: 'link-btn', onClick: linkClass } : undefined} onCreate={async (n: string) => { await call('class:create', course, n).catch(() => {}); await loadClasses(course); }} onDelete={async (n: string) => { if (confirm(`Delete class ${n} to trash?`)) { await call('class:delete', course, n).catch(() => {}); if (n === className) { setClassName(''); setStudents([]); setStudentTags({}); } setBulk(new Set()); await loadClasses(course); await loadLinked(course, assignment); } }} onRename={async (o: string, n: string) => { await call('class:rename', course, o, n).catch(() => {}); if (o === className) setClassName(n); setBulk(new Set()); await loadClasses(course); await loadLinked(course, assignment); }} badges={badges} createLabel="class" width={layout.colWidths[1]} extra={<>{!assignment && <button disabled={!className} onClick={importCsv}>Import CSV</button>}{assignment && <>{bulkLinkCount > 0 && <button onClick={bulkLink}>Link {bulkLinkCount}</button>}{bulkUnlinkCount > 0 && <button onClick={bulkUnlink}>Unlink {bulkUnlinkCount}</button>}</>}</>} />
      <div className="col-handle" onMouseDown={startColDrag(1)} />
      <Column disabled={!course} colRef={(el: HTMLDivElement | null) => { colRefs.current[2] = el; }} title="Assignments" items={assignments} selected={assignment} onSelect={selectAssignment} onCreate={async (n: string) => { await call('assignment:create', course, n).catch(() => {}); await loadAssignments(course); }} onDelete={async (n: string) => { if (confirm(`Delete assignment ${n} to trash?`)) { await call('assignment:delete', course, n).catch(() => {}); if (n === assignment) { setAssignment(''); setGrading(null); } await loadAssignments(course); } }} onRename={async (o: string, n: string) => { await call('assignment:rename', course, o, n).catch(() => {}); if (o === assignment) setAssignment(n); await loadAssignments(course); }} createLabel="assignment" width={layout.colWidths[2]} />
    </div>
    <div className="nav-divider" onMouseDown={startNavDrag} />
    <div className="workbench">
    <h2>Workbench {course && <span>› {course} {assignment && <>› {assignment} {className && <>› {className}</>}</>}</span>}</h2>
    {held && <div className="banner"><p>Warning: this will clear {gradedCount} student's grades</p><button onClick={async () => { await call('template:save', course, assignment, held.questions, held.key, { resetGrades: true }); setHeld(null); setSaveState('Saved'); }}>Confirm</button><button onClick={() => { setHeld(null); loadWorkbench(course, assignment, className); }}>Discard</button></div>}
    {assignment && <div className="cards">
      <section className="card"><h3>Template {saveState && <span className="badge">{saveState}</span>}</h3>
        {!hasTemplatePdf ? <button onClick={() => uploadPdf('template.pdf')}>Upload template PDF</button> : <>{templateImg && <div onMouseDown={e => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setDrawing({ x0: (e.clientX - r.left) / r.width, y0: (e.clientY - r.top) / r.height }); }} onMouseUp={e => { if (!drawing) return; const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); addRegion({ x: Math.min(drawing.x0, (e.clientX - r.left) / r.width), y: Math.min(drawing.y0, (e.clientY - r.top) / r.height), width: Math.abs((e.clientX - r.left) / r.width - drawing.x0), height: Math.abs((e.clientY - r.top) / r.height - drawing.y0) }); setDrawing(null); }} style={{ width: 400, cursor: 'crosshair' }}><img src={templateImg} style={{ width: '100%' }} alt="template page" /></div>}<p>{questions.length} question(s)</p><button onClick={() => uploadPdf('template.pdf')}>Re-upload template PDF</button></>}
      </section>
      <section className="card"><h3>Key</h3>
        {!hasKeyPdf ? <button onClick={() => uploadPdf('key.pdf')}>Upload key PDF</button> : <>{keyImgPreview && <img src={keyImgPreview} style={{ maxWidth: 400 }} alt="key page" />}<ul>{questions.map(qq => <li key={qq.id}>{qq.id} max <input type="number" value={key.maxPoints[qq.id] ?? ''} onBlur={e => setMax(qq.id, e.target.value)} onChange={e => setKey(k => ({ ...k, maxPoints: { ...k.maxPoints, [qq.id]: e.target.value === '' ? 0 : Number(e.target.value) } }))} /> <button onClick={() => removeQuestion(qq.id)}>Delete</button></li>)}</ul><p>Total max: {totalMax} · Missing max points: {missingMax}</p><button onClick={() => uploadPdf('key.pdf')}>Re-upload key PDF</button></>}
      </section>
    </div>}
    {assignment && <section><h3>Bundle</h3><button onClick={() => call('gda:export', course, assignment)}>Export .gda</button> <button onClick={async () => { const dir = await call('fs:pick-directory').catch(() => null); if (!dir) return; await call('gda:import', course, assignment, dir).catch(() => {}); await loadWorkbench(course, assignment, className); }}>Import .gda</button></section>}
    {assignment && className && !linkedNames.has(className) && <div className="banner"><p>Not given — {className} is not linked to {assignment}. Students are tagged N/A.</p></div>}
    <section><h3>Grade</h3>
      <button onClick={startQueue} disabled={!assignment || (!!className && !linkedNames.has(className))}>Grade</button>
      <p>Students: {students.map(s => s.student_id).join(', ') || 'select a class'}</p>
      {students.map(s => { const tag = studentTags[s.student_id]; return <span key={s.student_id} style={{ marginRight: 8 }}><button disabled={tag !== 'Ready'} onClick={async () => { const files = await call('pdf:list', course, assignment, className).catch(() => []); const f = files.find((x: string) => x.replace(/\.pdf$/i, '').toLowerCase() === s.student_id.toLowerCase()); f ? startGrading(s, f, className) : note([`No PDF for ${s.student_id}`]); }}>{s.student_id} {s.name}</button>{tag && <span className={`badge tag-${tag.toLowerCase()}`}>{tag}</span>}</span>; })}
    </section>
    {grading && q && <section><h3>Grading {grading.student.student_id} — {q.id} {grading.pageMismatch && '(full-page: page count mismatch)'}</h3>
      <button onClick={() => setGrading({ ...grading, showOriginal: !grading.showOriginal })}>Show original</button>
      <button onClick={() => navigate(-1)}>Previous</button><button onClick={() => navigate(1)}>Next</button>
      {grading.showOriginal ? <img src={grading.fullImg} style={{ maxWidth: 600 }} alt="full page" /> : <><div style={{ display: 'flex', gap: 16 }}><div><h4>Student</h4><img src={grading.studentImg} style={{ maxWidth: 400 }} alt="student crop" /></div><div><h4>Key</h4>{grading.keyImg ? <img src={grading.keyImg} style={{ maxWidth: 400 }} alt="key crop" /> : <p>No key crop</p>}</div></div>
      <label>Points (max {key.maxPoints[q.id] ?? ''}) <input value={grading.points[q.id] ?? ''} onChange={e => { if (e.target.value !== '' && parsePoints(e.target.value) === null) { note([`Invalid points: ${e.target.value} (decimals, dot only, no negatives)`]); return; } setGrading({ ...grading, points: { ...grading.points, [q.id]: e.target.value } }); }} /></label></>}
      <button onClick={confirmGrades}>Confirm &amp; save</button>
    </section>}
    {issues.length > 0 && <div className="banner"><ul>{issues.map((i, idx) => <li key={idx}>{i}</li>)}</ul><button aria-label="Dismiss issues" onClick={() => setIssues([])}>✕</button></div>}
    </div>
  </div>;
}

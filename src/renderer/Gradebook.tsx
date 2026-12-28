// The gradebook view: a whole course, one assignment, or one student. Points are changed in the grading view; how a score counts is changed here (ScoreDialog).
import { Fragment, useState, type ReactNode } from 'react';
import { mean, percentOf, type AssignmentInfo, type GradebookView, type Score, type StudentGrades } from '../core/finalGrades';
import type { Curve } from '../core/curve';
import { badgeText, CurveBadge } from './CurveFields';
import { SectionTag, sectionClass } from './SectionTag';
import { CurvePage } from './CurvePage';
import { ScoreDialog, type SaveScore } from './ScoreDialog';

export type Place = { cls: string; assignment: string; student: string; chart: boolean }; // blank: all classes / no assignment or student opened. chart: distribution instead of the table
export const COURSE_LEVEL: Place = { cls: '', assignment: '', student: '', chart: false };
export type OpenScore = { className: string; student_id: string; assignment: string; question?: string };
type Props = {
  data: GradebookView; course: string; courses: string[]; place: Place; setPlace: (p: Place) => void;
  onCourse: (c: string) => void; onFormat: () => void; onOpen: (s: OpenScore) => void; onCurve: (assignment: string | null, curve: Curve | null) => Promise<boolean>; onScore: SaveScore;
};
const num = (n: number) => String(Math.round(n * 10) / 10), pct = (n: number | null) => n === null ? '–' : `${num(n)}%`;
const idOf = (s: StudentGrades) => JSON.stringify([s.className, s.student_id]);

export function Gradebook({ data, course, courses, place, setPlace, onCourse, onFormat, onOpen, onCurve, onScore }: Props) {
  const [editing, setEditing] = useState<{ id: string; assignment: string } | null>(null);
  const classes = [...new Set(data.students.map(s => s.className))]; const students = data.students.filter(s => !place.cls || s.className === place.cls);
  const assignment = data.assignments.find(a => a.name === place.assignment), student = data.students.find(s => idOf(s) === place.student);
  const open = (s: StudentGrades, a: AssignmentInfo, question?: string) => onOpen({ className: s.className, student_id: s.student_id, assignment: a.name, question });
  const nameCell = (s: StudentGrades) => <><td>{s.className}</td><th scope="row"><button className="link" onClick={() => setPlace({ ...place, student: idOf(s) })}>{s.student_id} {s.name}</button></th></>;
  const edit = (s: StudentGrades, a: AssignmentInfo) => setEditing({ id: idOf(s), assignment: a.name });
  const edited = editing && { s: data.students.find(s => idOf(s) === editing.id), a: data.assignments.find(a => a.name === editing.assignment) };
  const shared = { students, open, edit, nameCell };
  // What the page shows, whether it was picked here or clicked in a table. A student is only listed while open.
  const badge = (curve: Curve | null) => curve ? { className: `curve-${curve.kind}`, 'data-badge': badgeText(curve) } : {};
  const show = (assignment: string) => setPlace({ ...place, assignment, student: '' });
  return <main className="gradebook">
    <div className="bar-row">
      <select aria-label="Course" value={course} onChange={e => onCourse(e.target.value)}><option value="" disabled>Select a course</option>{courses.map(c => <option key={c}>{c}</option>)}</select>
      {course && <><select aria-label="Class" value={place.cls} onChange={e => setPlace({ ...place, cls: e.target.value })}><option value="">All classes</option>{classes.map(c => <option key={c}>{c}</option>)}</select>
        <label>Show <select aria-label="Show" className="badges" value={student ? place.student : assignment?.name ?? ''} onChange={e => show(e.target.value)}><option value="" {...badge(data.finalCurve)}>Full course</option>{data.assignments.map(x => <option key={x.name} value={x.name} {...badge(x.curve)}>{x.name}</option>)}{student && <option value={place.student}>{student.student_id} {student.name}</option>}</select></label>
        <span className="tools" role="tablist">{[false, true].map(c => <button key={String(c)} role="tab" aria-selected={c === (place.chart && !student)} className={c === (place.chart && !student) ? 'on' : ''} disabled={c && !!student} title={c && student ? 'Show the full course or an assignment to see its distribution' : undefined} onClick={() => { if (c !== place.chart) setPlace({ ...place, chart: c }); }}>{c ? 'Distribution & Curves' : 'Table'}</button>)}</span>
        <button onClick={onFormat}>Grade settings</button></>}
    </div>
    {course && <>
      {data.problem && <p className="notice">No final grades yet: {data.problem} <button onClick={onFormat}>Open grade settings</button></p>}
      {student ? <StudentPage s={student} data={data} open={open} edit={edit} onAssignment={a => setPlace({ ...place, student: '', assignment: a, chart: false })} />
        : place.chart ? <CurvePage data={data} a={assignment} classes={classes} shown={place.cls ? [place.cls] : classes} onCurve={onCurve} />
        : assignment ? <AssignmentPage a={assignment} sections={data.sections} {...shared} />
        : <CoursePage data={data} {...shared} onAssignment={a => setPlace({ ...place, assignment: a })} />}
      {data.former > 0 && <p className="muted">{data.former} student(s) with grades are no longer in a class list, so they aren't shown.</p>}
    </>}
    {edited?.s && edited.a && <ScoreDialog s={edited.s} a={edited.a} onClose={() => setEditing(null)} onSave={async (...change) => { const e = await onScore(...change); if (!e) setEditing(null); return e; }} />}
  </main>;
}

type Shared = { students: StudentGrades[]; open: (s: StudentGrades, a: AssignmentInfo, question?: string) => void; edit: (s: StudentGrades, a: AssignmentInfo) => void; nameCell: (s: StudentGrades) => ReactNode };
function CoursePage({ data, students, open, edit, nameCell, onAssignment }: Shared & { data: GradebookView; onAssignment: (a: string) => void }) {
  if (!data.students.length) return <p>No students yet. Add a class and import its list in the grading view.</p>;
  const split = data.sections.length > 1;
  const groups: { section: string | null; weight?: number; items: AssignmentInfo[] }[] = !split ? [{ section: null, items: data.assignments }]
    : [...data.sections.map(x => ({ section: x.name, weight: x.weight, items: data.assignments.filter(a => a.section === x.name) })), { section: null, items: data.assignments.filter(a => !a.section) }].filter(g => g.items.length);
  const gradeIn = (s: StudentGrades, section: string) => s.sections.find(x => x.name === section)?.percent ?? null, tall = split ? 2 : 1;
  const columns = (cell: (a: AssignmentInfo) => ReactNode, grade: (section: string) => ReactNode, As: 'td' | 'th' = 'td') => groups.map(g => <Fragment key={g.section ?? ''}>
    {g.items.map((a, i) => <As key={a.name} className={!split ? undefined : `${i ? '' : 'first '}${g.section === null ? '' : `in-section ${sectionClass(g.section, data.sections)}`}`}>{cell(a)}</As>)}{g.section !== null && <As className={`section-grade ${sectionClass(g.section, data.sections)}`}>{grade(g.section)}</As>}</Fragment>);
  const names = columns(a => <><button className="link" onClick={() => onAssignment(a.name)}>{a.name}</button><small>{a.max === null ? 'key not finished' : `${num(a.max)}pts`}</small>{a.curve && <small><CurveBadge curve={a.curve} /></small>}</>, x => `${x} grade`, 'th');
  const final = <th rowSpan={tall} className={split ? 'first' : undefined}>Final{data.finalCurve && <small><CurveBadge curve={data.finalCurve} /></small>}</th>;
  return <div className="sheet"><table>
    <thead><tr><th rowSpan={tall}>Class</th><th rowSpan={tall} className="name" ref={el => { el?.closest('table')!.style.setProperty('--name-width', `${el.offsetWidth}px`); }}>Student</th>{split ? groups.map(g => <th key={g.section ?? ''} className="first group" colSpan={g.items.length + (g.section === null ? 0 : 1)}>{g.section === null ? 'No section' : <span className="stay"><SectionTag name={g.section} sections={data.sections} /> <span className="muted">{num(g.weight!)}%</span></span>}</th>) : names}{final}</tr>{split && <tr>{names}</tr>}</thead>
    <tbody>{students.map(s => <tr key={idOf(s)}>{nameCell(s)}{columns(a => <ScoreCell score={s.scores[a.name]} a={a} onClick={() => open(s, a)} onEdit={() => edit(s, a)} />, x => pct(gradeIn(s, x)))}<td className={split ? 'first' : undefined}><b>{pct(s.final)}</b>{curvedFinal(s) && <small> was {pct(s.uncurved)}</small>}</td></tr>)}</tbody>
    <tfoot><tr><td /><th scope="row">Average</th>{columns(a => <>{pct(mean(finished(students, a).map(s => percentOf(s.scores[a.name].earned, a.max!)).filter(p => p !== null)))}{a.curve && finished(students, a).length > 0 && <small> curved {pct(mean(finished(students, a).map(s => s.scores[a.name].curved ?? percentOf(s.scores[a.name].earned, a.max!)).filter(p => p !== null)))}</small>}</>, x => pct(mean(students.map(s => gradeIn(s, x)).filter(p => p !== null))))}<td className={split ? 'first' : undefined}><b>{pct(mean(students.map(s => s.final).filter(f => f !== null)))}</b></td></tr></tfoot>
  </table></div>;
}
const curvedFinal = (s: StudentGrades) => s.final !== null && num(s.final) !== num(s.uncurved!);
// Averages use only finished work that was handed in, whatever missing work counts as.
const finished = (students: StudentGrades[], a: AssignmentInfo) => students.filter(s => s.scores[a.name].status === 'Graded');

function AssignmentPage({ a, sections, students, open, edit, nameCell }: Shared & { a: AssignmentInfo; sections: GradebookView['sections'] }) {
  const done = finished(students, a), average = (value: (s: StudentGrades) => number) => mean(done.map(value));
  const total = average(s => s.scores[a.name].earned);
  return <><h2>{a.name} {a.section && sections.length > 1 && <SectionTag name={a.section} sections={sections} />}</h2>{(a.curve || a.missingAs !== null || a.latePenalty !== null) && <p className="muted">{a.curve && <CurveBadge curve={a.curve} />} {[a.missingAs !== null && `Missing work counts as ${pct(a.missingAs)}`, a.latePenalty !== null && `Late work loses ${pct(a.latePenalty)}`].filter(Boolean).join(' · ')}</p>}<div className="sheet"><table>
    <thead><tr><th>Class</th><th className="name">Student</th><th>Score</th>{a.questions.map(q => <th key={q.id}>{q.id}<small>{q.max === null ? 'no points set' : `${num(q.max)}pts`}</small></th>)}</tr></thead>
    <tbody>{students.map(s => { const score = s.scores[a.name]; return <tr key={idOf(s)}>{nameCell(s)}<td><ScoreCell score={score} a={a} onClick={() => open(s, a)} onEdit={() => edit(s, a)} /></td>
      {a.questions.map(q => <td key={q.id}>{score.points[q.id] && <button className={`link ${score.recheck.includes(q.id) ? 'warn' : ''}`} title={score.recheck.includes(q.id) ? 'Needs a recheck' : undefined} onClick={() => open(s, a, q.id)}>{score.points[q.id]}</button>}</td>)}</tr>; })}</tbody>
    <tfoot><tr><td /><th scope="row">Average of {done.length} graded</th><td>{total === null ? '–' : <>{num(total)}/{num(a.max!)} <small>{pct(percentOf(total, a.max!))}</small></>}</td>
      {a.questions.map(q => { const m = average(s => Number(s.scores[a.name].points[q.id])); return <td key={q.id}>{m === null ? '–' : <>{num(m)} <small>{pct(percentOf(m, q.max!))}</small></>}</td>; })}</tr></tfoot>
  </table></div></>;
}

function StudentPage({ s, data, open, edit, onAssignment }: { s: StudentGrades; data: GradebookView; open: Shared['open']; edit: Shared['edit']; onAssignment: (a: string) => void }) {
  return <><h2>{s.student_id} {s.name} <small>{s.className}</small></h2>
    {s.sections.length > 0 && <p><b>Final {pct(s.final)}</b>{curvedFinal(s) ? <>, curved from {pct(s.uncurved)} = </> : ' = '}{s.sections.map(x => `${x.name} ${pct(x.percent)} × ${num(x.weight)}%`).join(' + ')}{s.final !== null && s.sections.some(x => x.percent === null) && ', with the other weights scaled up to fill in sections that have nothing yet'}</p>}
    <div className="sheet"><table>
      <thead><tr><th>Assignment</th><th>Section</th><th>Score</th><th>Questions</th></tr></thead>
      <tbody>{data.assignments.map(a => { const score = s.scores[a.name]; return <tr key={a.name}><th scope="row"><button className="link" onClick={() => onAssignment(a.name)}>{a.name}</button></th><td>{!a.section ? '–' : data.sections.length > 1 ? <SectionTag name={a.section} sections={data.sections} /> : a.section}</td><td><ScoreCell score={score} a={a} onClick={() => open(s, a)} onEdit={() => edit(s, a)} /></td>
        <td className="wrap">{a.questions.filter(q => score.points[q.id]).map(q => <button key={q.id} className={`link ${score.recheck.includes(q.id) ? 'warn' : ''}`} onClick={() => open(s, a, q.id)}>{q.id} {score.points[q.id]}/{q.max ?? '?'}</button>)}</td></tr>; })}</tbody>
    </table></div></>;
}

// The score as graded, then only what changes how it counts.
function ScoreCell({ score, a, onClick, onEdit }: { score: Score; a: AssignmentInfo; onClick: () => void; onEdit: () => void }) {
  if (score.status === 'N/A') return <span className="muted">N/A</span>;
  const raw = score.status === 'Graded' ? percentOf(score.earned, a.max!) : null, shown = score.curved ?? raw, differs = (p: number | null) => p !== null && (shown === null || num(p) !== num(shown));
  const replaced = !!score.dropped || !!score.choice;
  const main = score.status === 'Missing' ? <span className={score.late ? 'warn' : 'missing'}>{score.late ? 'Late, not turned in' : 'Missing'}</span>
    : score.status === 'Graded' ? <button className="link" onClick={onClick}>{num(score.earned)}/{num(a.max!)} {raw !== null && <small>{pct(raw)}{score.curved !== null && num(score.curved) !== num(raw) && `, curved ${pct(score.curved)}`}</small>}</button>
    : <button className={`link ${score.status === 'Recheck' ? 'warn' : 'muted'}`} title="Not counted until it's finished" onClick={onClick}>{score.status === 'Partly graded' ? `${score.done}/${a.questions.length} graded` : score.status}</button>;
  return <div className="score"><div>{replaced ? <s>{main}</s> : main}
    {score.late && score.submitted && <> <span className="badge warn">Late</span></>}{score.choice && 'grade' in score.choice && <> <span className="badge edited" title="Set by hand">Edited</span></>}
    {score.dropped && <> <span className="badge" title={score.dropped === 'lowest' ? `One of the lowest in ${a.section}, so it's left out` : 'Dropped by hand'}>{score.dropped === 'lowest' ? 'Lowest, dropped' : 'Dropped'}</span></>}
    {!score.dropped && score.counts && differs(score.percent) && <small className="counts">counts as {pct(score.percent)}</small>}</div>
    <button className="icon-btn" aria-label="Change how this counts" title="Late, set the grade, or drop it" onClick={onEdit}>▾</button></div>;
}

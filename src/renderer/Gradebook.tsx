// The gradebook view: a whole course, one assignment, or one student. View only; points are changed in the grading view.
import { type ReactNode } from 'react';
import { mean, percentOf, type AssignmentInfo, type GradebookView, type Score, type StudentGrades } from '../core/finalGrades';
import { describeCurve, type Curve } from '../core/curve';
import { CurvePage } from './CurvePage';

export type Place = { cls: string; assignment: string; student: string; chart: boolean }; // blank: all classes / no assignment or student opened. chart: distribution instead of the table
export const COURSE_LEVEL: Place = { cls: '', assignment: '', student: '', chart: false };
export type OpenScore = { className: string; student_id: string; assignment: string; question?: string };
type Props = {
  data: GradebookView; course: string; courses: string[]; place: Place; setPlace: (p: Place) => void;
  onCourse: (c: string) => void; onFormat: () => void; onOpen: (s: OpenScore) => void; onCurve: (assignment: string | null, curve: Curve | null) => Promise<boolean>;
};
const num = (n: number) => String(Math.round(n * 10) / 10), pct = (n: number | null) => n === null ? '–' : `${num(n)}%`;
const idOf = (s: StudentGrades) => JSON.stringify([s.className, s.student_id]);

export function Gradebook({ data, course, courses, place, setPlace, onCourse, onFormat, onOpen, onCurve }: Props) {
  const classes = [...new Set(data.students.map(s => s.className))]; const students = data.students.filter(s => !place.cls || s.className === place.cls);
  const assignment = data.assignments.find(a => a.name === place.assignment), student = data.students.find(s => idOf(s) === place.student);
  const open = (s: StudentGrades, a: AssignmentInfo, question?: string) => onOpen({ className: s.className, student_id: s.student_id, assignment: a.name, question });
  const nameCell = (s: StudentGrades) => <><td>{s.className}</td><th scope="row"><button className="link" onClick={() => setPlace({ ...place, student: idOf(s) })}>{s.student_id} {s.name}</button></th></>;
  const shared = { students, open, nameCell };
  return <main className="gradebook">
    <div className="bar-row">
      <select aria-label="Course" value={course} onChange={e => onCourse(e.target.value)}><option value="" disabled>Select a course</option>{courses.map(c => <option key={c}>{c}</option>)}</select>
      {course && <><select aria-label="Class" value={place.cls} onChange={e => setPlace({ ...place, cls: e.target.value })}><option value="">All classes</option>{classes.map(c => <option key={c}>{c}</option>)}</select>
        <button onClick={onFormat}>Grade settings</button>
        {(assignment || student) && <button onClick={() => setPlace({ ...COURSE_LEVEL, cls: place.cls, chart: place.chart && !student })}>All assignments</button>}
        {!student && <span className="tools" role="tablist">{[false, true].map(c => <button key={String(c)} role="tab" aria-selected={c === place.chart} className={c === place.chart ? 'on' : ''} onClick={() => { if (c !== place.chart) setPlace({ ...place, chart: c }); }}>{c ? 'Distribution & Curves' : 'Table'}</button>)}</span>}</>}
    </div>
    {course && <>
      {data.problem && <p className="notice">No final grades yet: {data.problem} <button onClick={onFormat}>Open grade settings</button></p>}
      {student ? <StudentPage s={student} data={data} open={open} onAssignment={a => setPlace({ ...place, student: '', assignment: a, chart: false })} />
        : place.chart ? <CurvePage data={data} a={assignment} classes={classes} shown={place.cls ? [place.cls] : classes} onCurve={onCurve} onPick={name => setPlace({ ...place, assignment: name })} />
        : assignment ? <AssignmentPage a={assignment} {...shared} />
        : <CoursePage data={data} {...shared} onAssignment={a => setPlace({ ...place, assignment: a })} />}
      {data.former > 0 && <p className="muted">{data.former} student(s) with grades are no longer in a class list, so they aren't shown.</p>}
    </>}
  </main>;
}

type Shared = { students: StudentGrades[]; open: (s: StudentGrades, a: AssignmentInfo, question?: string) => void; nameCell: (s: StudentGrades) => ReactNode };
function CoursePage({ data, students, open, nameCell, onAssignment }: Shared & { data: GradebookView; onAssignment: (a: string) => void }) {
  if (!data.students.length) return <p>No students yet. Add a class and import its list in the grading view.</p>;
  return <div className="sheet"><table>
    <thead><tr><th>Class</th><th className="name">Student</th>{data.assignments.map(a => <th key={a.name}><button className="link" onClick={() => onAssignment(a.name)}>{a.name}</button><small>{[a.section, a.max === null ? 'key not finished' : `${num(a.max)} points`].filter(Boolean).join(' · ')}</small><CurveTag curve={a.curve} /></th>)}<th>Final<CurveTag curve={data.finalCurve} label="Course curve" /></th></tr></thead>
    <tbody>{students.map(s => <tr key={idOf(s)}>{nameCell(s)}{data.assignments.map(a => <td key={a.name}><ScoreCell score={s.scores[a.name]} a={a} onClick={() => open(s, a)} /></td>)}<td><b>{pct(s.final)}</b>{curvedFinal(s) && <small> was {pct(s.uncurved)}</small>}</td></tr>)}</tbody>
    <tfoot><tr><td /><th scope="row">Average</th>{data.assignments.map(a => <td key={a.name}>{pct(mean(finished(students, a).map(s => percentOf(s.scores[a.name].earned, a.max!)).filter(p => p !== null)))}{a.curve && finished(students, a).length > 0 && <small> curved {pct(mean(finished(students, a).map(s => s.scores[a.name].curved ?? percentOf(s.scores[a.name].earned, a.max!)).filter(p => p !== null)))}</small>}</td>)}<td><b>{pct(mean(students.map(s => s.final).filter(f => f !== null)))}</b></td></tr></tfoot>
  </table></div>;
}
const curvedFinal = (s: StudentGrades) => s.final !== null && num(s.final) !== num(s.uncurved!);
const CurveTag = ({ curve, label = 'Curve' }: { curve: Curve | null; label?: string }) => curve && <small title={describeCurve(curve)}>{label}: {describeCurve({ kind: curve.kind, amount: curve.amount })}</small>;
// Averages use only finished work that was handed in, whatever missing work counts as.
const finished = (students: StudentGrades[], a: AssignmentInfo) => students.filter(s => s.scores[a.name].status === 'Graded');

function AssignmentPage({ a, students, open, nameCell }: Shared & { a: AssignmentInfo }) {
  const done = finished(students, a), average = (value: (s: StudentGrades) => number) => mean(done.map(value));
  const total = average(s => s.scores[a.name].earned);
  return <><h2>{a.name} <small>{a.section}</small></h2>{(a.curve || a.missingAs !== null) && <p className="muted">{[a.curve && `Curve: ${describeCurve(a.curve)}`, a.missingAs !== null && `Missing work counts as ${pct(a.missingAs)}`].filter(Boolean).join(' · ')}</p>}<div className="sheet"><table>
    <thead><tr><th>Class</th><th className="name">Student</th><th>Score</th>{a.questions.map(q => <th key={q.id}>{q.id}<small>{q.max === null ? 'no points set' : `of ${num(q.max)}`}</small></th>)}</tr></thead>
    <tbody>{students.map(s => { const score = s.scores[a.name]; return <tr key={idOf(s)}>{nameCell(s)}<td><ScoreCell score={score} a={a} onClick={() => open(s, a)} /></td>
      {a.questions.map(q => <td key={q.id}>{score.points[q.id] && <button className={`link ${score.recheck.includes(q.id) ? 'warn' : ''}`} title={score.recheck.includes(q.id) ? 'Needs a recheck' : undefined} onClick={() => open(s, a, q.id)}>{score.points[q.id]}</button>}</td>)}</tr>; })}</tbody>
    <tfoot><tr><td /><th scope="row">Average of {done.length} graded</th><td>{total === null ? '–' : <>{num(total)}/{num(a.max!)} <small>{pct(percentOf(total, a.max!))}</small></>}</td>
      {a.questions.map(q => { const m = average(s => Number(s.scores[a.name].points[q.id])); return <td key={q.id}>{m === null ? '–' : <>{num(m)} <small>{pct(percentOf(m, q.max!))}</small></>}</td>; })}</tr></tfoot>
  </table></div></>;
}

function StudentPage({ s, data, open, onAssignment }: { s: StudentGrades; data: GradebookView; open: Shared['open']; onAssignment: (a: string) => void }) {
  return <><h2>{s.student_id} {s.name} <small>{s.className}</small></h2>
    {s.sections.length > 0 && <p><b>Final {pct(s.final)}</b>{curvedFinal(s) ? <>, curved from {pct(s.uncurved)} = </> : ' = '}{s.sections.map(x => `${x.name} ${pct(x.percent)} × ${num(x.weight)}%`).join(' + ')}{s.final !== null && s.sections.some(x => x.percent === null) && ', with the other weights scaled up to fill in sections that have nothing yet'}</p>}
    <div className="sheet"><table>
      <thead><tr><th>Assignment</th><th>Section</th><th>Score</th><th>Questions</th></tr></thead>
      <tbody>{data.assignments.map(a => { const score = s.scores[a.name]; return <tr key={a.name}><th scope="row"><button className="link" onClick={() => onAssignment(a.name)}>{a.name}</button></th><td>{a.section ?? '–'}</td><td><ScoreCell score={score} a={a} onClick={() => open(s, a)} /></td>
        <td className="wrap">{a.questions.filter(q => score.points[q.id]).map(q => <button key={q.id} className={`link ${score.recheck.includes(q.id) ? 'warn' : ''}`} onClick={() => open(s, a, q.id)}>{q.id} {score.points[q.id]}/{q.max ?? '?'}</button>)}</td></tr>; })}</tbody>
    </table></div></>;
}

function ScoreCell({ score, a, onClick }: { score: Score; a: AssignmentInfo; onClick: () => void }) {
  if (score.status === 'N/A') return <span className="muted">N/A</span>;
  if (score.status === 'Missing') return <span className="warn">Missing{score.counts && <small>counts as {pct(a.missingAs)}</small>}</span>;
  if (score.status === 'Graded') return <button className="link" onClick={onClick}>{num(score.earned)}/{num(a.max!)} <small>{pct(percentOf(score.earned, a.max!))}{score.curved !== null && num(score.curved) !== num(percentOf(score.earned, a.max!)!) && `, curved ${pct(score.curved)}`}</small></button>;
  return <button className={`link ${score.status === 'Recheck' ? 'warn' : 'muted'}`} title="Not counted until it's finished" onClick={onClick}>{score.status === 'Partly graded' ? `${score.done}/${a.questions.length} graded` : score.status}</button>;
}

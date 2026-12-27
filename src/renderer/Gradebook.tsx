// The gradebook view: a whole course, one assignment, or one student. View only; points are changed in the grading view.
import { useEffect, useState, type ReactNode } from 'react';
import { mean, percentOf, type AssignmentInfo, type GradebookView, type Score, type StudentGrades } from '../core/finalGrades';
import { parsePoints } from '../core/gradebook';
import { Distribution, type Group } from './Distribution';

export type Place = { cls: string; assignment: string; student: string; chart: boolean }; // blank: all classes / no assignment or student opened. chart: distribution instead of the table
export const COURSE_LEVEL: Place = { cls: '', assignment: '', student: '', chart: false };
export type OpenScore = { className: string; student_id: string; assignment: string; question?: string };
type Props = {
  data: GradebookView; course: string; courses: string[]; place: Place; setPlace: (p: Place) => void;
  onCourse: (c: string) => void; onFormat: () => void; onOpen: (s: OpenScore) => void; onMissing: (assignments: string[], percent: number | null) => Promise<boolean>;
};
const num = (n: number) => String(Math.round(n * 10) / 10), pct = (n: number | null) => n === null ? '–' : `${num(n)}%`;
const idOf = (s: StudentGrades) => JSON.stringify([s.className, s.student_id]);

export function Gradebook({ data, course, courses, place, setPlace, onCourse, onFormat, onOpen, onMissing }: Props) {
  const classes = [...new Set(data.students.map(s => s.className))]; const students = data.students.filter(s => !place.cls || s.className === place.cls);
  const assignment = data.assignments.find(a => a.name === place.assignment), student = data.students.find(s => idOf(s) === place.student);
  const open = (s: StudentGrades, a: AssignmentInfo, question?: string) => onOpen({ className: s.className, student_id: s.student_id, assignment: a.name, question });
  const nameCell = (s: StudentGrades) => <><td>{s.className}</td><th scope="row"><button className="link" onClick={() => setPlace({ ...place, student: idOf(s) })}>{s.student_id} {s.name}</button></th></>;
  const shared = { students, open, nameCell };
  return <main className="gradebook">
    <div className="bar-row">
      <select aria-label="Course" value={course} onChange={e => onCourse(e.target.value)}><option value="" disabled>Select a course</option>{courses.map(c => <option key={c}>{c}</option>)}</select>
      {course && <><select aria-label="Class" value={place.cls} onChange={e => setPlace({ ...place, cls: e.target.value })}><option value="">All classes</option>{classes.map(c => <option key={c}>{c}</option>)}</select>
        <button onClick={onFormat}>Grade format</button>
        {(assignment || student) && <button onClick={() => setPlace({ ...COURSE_LEVEL, cls: place.cls, chart: place.chart && !student })}>All assignments</button>}
        {!student && <span className="tools" role="tablist">{[false, true].map(c => <button key={String(c)} role="tab" aria-selected={c === place.chart} className={c === place.chart ? 'on' : ''} onClick={() => { if (c !== place.chart) setPlace({ ...place, chart: c }); }}>{c ? 'Distribution' : 'Table'}</button>)}</span>}</>}
    </div>
    {course && <>
      {data.problem && <p className="notice">No final grades yet: {data.problem} <button onClick={onFormat}>Set grade format</button></p>}
      {student ? <StudentPage s={student} data={data} open={open} onAssignment={a => setPlace({ ...place, student: '', assignment: a, chart: false })} />
        : place.chart ? <ChartPage data={data} students={students} a={assignment} classes={place.cls ? [place.cls] : classes} onPick={name => setPlace({ ...place, assignment: name })} />
        : assignment ? <AssignmentPage a={assignment} {...shared} missing={<MissingRule key={assignment.name} assignments={[assignment]} onSet={onMissing} />} />
        : <CoursePage data={data} {...shared} onAssignment={a => setPlace({ ...place, assignment: a })} missing={data.assignments.length > 0 && <MissingRule assignments={data.assignments} onSet={onMissing} />} />}
      {data.former > 0 && <p className="muted">{data.former} student(s) with grades are no longer in a class list, so they aren't shown.</p>}
    </>}
  </main>;
}

// Assignment scores leave missing work out, so zeros can't distort the shape. Final grades already follow the course's missing rule.
function ChartPage({ data, students, a, classes, onPick }: { data: GradebookView; students: StudentGrades[]; a?: AssignmentInfo; classes: string[]; onPick: (assignment: string) => void }) {
  const percent = (s: StudentGrades) => a ? (s.scores[a.name].status === 'Graded' ? percentOf(s.scores[a.name].earned, a.max!) : null) : s.final;
  const groups = classes.map((name): Group => {
    const inClass = students.filter(s => s.className === name && s.scores[a?.name ?? '']?.status !== 'N/A'), scores = inClass.flatMap(s => { const p = percent(s); return p === null ? [] : [{ student: `${s.student_id} ${s.name}`, percent: p }]; });
    return { name, scores, left: inClass.length - scores.length };
  });
  return <><div className="bar-row"><label>Show <select aria-label="Show" value={a?.name ?? ''} onChange={e => onPick(e.target.value)}><option value="">Final grades</option>{data.assignments.map(x => <option key={x.name} value={x.name}>{x.name}</option>)}</select></label></div>
    <Distribution groups={groups} leftLabel={a ? 'Not counted' : 'No grade yet'} /></>;
}

type Shared = { students: StudentGrades[]; open: (s: StudentGrades, a: AssignmentInfo, question?: string) => void; nameCell: (s: StudentGrades) => ReactNode; missing: ReactNode };
function CoursePage({ data, students, open, nameCell, missing, onAssignment }: Shared & { data: GradebookView; onAssignment: (a: string) => void }) {
  if (!data.students.length) return <p>No students yet. Add a class and import its list in the grading view.</p>;
  return <>{missing}<div className="sheet"><table>
    <thead><tr><th>Class</th><th className="name">Student</th>{data.assignments.map(a => <th key={a.name}><button className="link" onClick={() => onAssignment(a.name)}>{a.name}</button><small>{[a.section, a.max === null ? 'key not finished' : `${num(a.max)} points`].filter(Boolean).join(' · ')}</small></th>)}<th>Final</th></tr></thead>
    <tbody>{students.map(s => <tr key={idOf(s)}>{nameCell(s)}{data.assignments.map(a => <td key={a.name}><ScoreCell score={s.scores[a.name]} a={a} onClick={() => open(s, a)} /></td>)}<td><b>{pct(s.final)}</b></td></tr>)}</tbody>
    <tfoot><tr><td /><th scope="row">Average</th>{data.assignments.map(a => <td key={a.name}>{pct(mean(finished(students, a).map(s => percentOf(s.scores[a.name].earned, a.max!)).filter(p => p !== null)))}</td>)}<td><b>{pct(mean(students.map(s => s.final).filter(f => f !== null)))}</b></td></tr></tfoot>
  </table></div></>;
}
// Averages use only finished work that was handed in, whatever missing work counts as.
const finished = (students: StudentGrades[], a: AssignmentInfo) => students.filter(s => s.scores[a.name].status === 'Graded');

function AssignmentPage({ a, students, open, nameCell, missing }: Shared & { a: AssignmentInfo }) {
  const done = finished(students, a), average = (value: (s: StudentGrades) => number) => mean(done.map(value));
  const total = average(s => s.scores[a.name].earned);
  return <><h2>{a.name} <small>{a.section}</small></h2>{missing}<div className="sheet"><table>
    <thead><tr><th>Class</th><th className="name">Student</th><th>Score</th>{a.questions.map(q => <th key={q.id}>{q.id}<small>{q.max === null ? 'no points set' : `of ${num(q.max)}`}</small></th>)}</tr></thead>
    <tbody>{students.map(s => { const score = s.scores[a.name]; return <tr key={idOf(s)}>{nameCell(s)}<td><ScoreCell score={score} a={a} onClick={() => open(s, a)} /></td>
      {a.questions.map(q => <td key={q.id}>{score.points[q.id] && <button className={`link ${score.recheck.includes(q.id) ? 'warn' : ''}`} title={score.recheck.includes(q.id) ? 'Needs a recheck' : undefined} onClick={() => open(s, a, q.id)}>{score.points[q.id]}</button>}</td>)}</tr>; })}</tbody>
    <tfoot><tr><td /><th scope="row">Average of {done.length} graded</th><td>{total === null ? '–' : <>{num(total)}/{num(a.max!)} <small>{pct(percentOf(total, a.max!))}</small></>}</td>
      {a.questions.map(q => { const m = average(s => Number(s.scores[a.name].points[q.id])); return <td key={q.id}>{m === null ? '–' : <>{num(m)} <small>{pct(percentOf(m, q.max!))}</small></>}</td>; })}</tr></tfoot>
  </table></div></>;
}

function StudentPage({ s, data, open, onAssignment }: { s: StudentGrades; data: GradebookView; open: Shared['open']; onAssignment: (a: string) => void }) {
  return <><h2>{s.student_id} {s.name} <small>{s.className}</small></h2>
    {s.sections.length > 0 && <p><b>Final {pct(s.final)}</b> = {s.sections.map(x => `${x.name} ${pct(x.percent)} × ${num(x.weight)}%`).join(' + ')}{s.final !== null && s.sections.some(x => x.percent === null) && ', with the other weights scaled up to fill in sections that have nothing yet'}</p>}
    <div className="sheet"><table>
      <thead><tr><th>Assignment</th><th>Section</th><th>Score</th><th>Questions</th></tr></thead>
      <tbody>{data.assignments.map(a => { const score = s.scores[a.name]; return <tr key={a.name}><th scope="row"><button className="link" onClick={() => onAssignment(a.name)}>{a.name}</button></th><td>{a.section ?? '–'}</td><td><ScoreCell score={score} a={a} onClick={() => open(s, a)} /></td>
        <td className="wrap">{a.questions.filter(q => score.points[q.id]).map(q => <button key={q.id} className={`link ${score.recheck.includes(q.id) ? 'warn' : ''}`} onClick={() => open(s, a, q.id)}>{q.id} {score.points[q.id]}/{q.max ?? '?'}</button>)}</td></tr>; })}</tbody>
    </table></div></>;
}

function ScoreCell({ score, a, onClick }: { score: Score; a: AssignmentInfo; onClick: () => void }) {
  if (score.status === 'N/A') return <span className="muted">N/A</span>;
  if (score.status === 'Missing') return <span className="warn">Missing{score.counts && <small>counts as {pct(a.missingAs)}</small>}</span>;
  if (score.status === 'Graded') return <button className="link" onClick={onClick}>{num(score.earned)}/{num(a.max!)} <small>{pct(percentOf(score.earned, a.max!))}</small></button>;
  return <button className={`link ${score.status === 'Recheck' ? 'warn' : 'muted'}`} title="Not counted until it's finished" onClick={onClick}>{score.status === 'Partly graded' ? `${score.done}/${a.questions.length} graded` : score.status}</button>;
}

// Sets what missing work counts as. gradebook.csv still says Missing.
function MissingRule({ assignments, onSet }: { assignments: AssignmentInfo[]; onSet: Props['onMissing'] }) {
  const now = new Set(assignments.map(a => a.missingAs)), same = now.size === 1 ? [...now][0] : null; const start = same === null ? '' : String(same);
  const [draft, setDraft] = useState(start); useEffect(() => setDraft(start), [start]);
  const value = draft.trim() === '' ? null : parsePoints(draft), bad = draft.trim() !== '' && (value === null || value > 100);
  return <form className="bar-row" onSubmit={e => { e.preventDefault(); if (!bad) void onSet(assignments.map(a => a.name), value); }}>
    <label>Missing work counts as <input className="weight" inputMode="decimal" aria-label="Missing work counts as" value={draft} onChange={e => setDraft(e.target.value)} /> %</label>
    <button disabled={bad || (now.size === 1 && value === same)}>{assignments.length > 1 ? 'Apply to all assignments' : 'Apply'}</button>
    <span className="muted">{bad ? 'Enter 0 to 100, or leave it blank.' : now.size > 1 ? 'Assignments have different settings now.' : 'Blank means it isn\'t counted.'}</span>
  </form>;
}

// The student's pages next to the key's. Holds how far each page was moved, so dragging redraws only these.
// With `linked`, the first student page and the first key page move and zoom together, and so on down.
import { useEffect, useRef, useState } from 'react';
import { Viewer, type Marking, type Shift, type View } from './Viewer';

type Side = 'student' | 'key'; type Shifts = Record<string, Shift | null>;
const at = (side: Side, i: number) => `${side} ${i}`;
export function GradingPages({ student, answer, marking, linked }: { student: View[]; answer: View[]; marking: Marking; linked: boolean }) { // answer: the key's pages
  const [shifts, setShifts] = useState<Shifts>({}); const last = useRef<Side>('student');
  useEffect(() => { setShifts({}); last.current = 'student'; }, [student, answer]);
  useEffect(() => { // when turned on, the other side joins the one that was moved last
    if (linked) setShifts(s => { const next = { ...s }; for (let i = 0; i < Math.max(student.length, answer.length); i++) next[at('student', i)] = next[at('key', i)] = s[at(last.current, i)] ?? null; return next; });
  }, [linked]);
  const move = (side: Side, i: number) => (change: (s: Shift | null) => Shift | null) => {
    last.current = side;
    setShifts(s => { const next = change(s[at(side, i)] ?? null); return linked ? { ...s, [at('student', i)]: next, [at('key', i)]: next } : { ...s, [at(side, i)]: next }; });
  };
  const viewer = (side: Side) => (view: View, i: number) => <Viewer key={i} view={view} label={`${side} answer`} marking={side === 'student' ? marking : undefined} scrollZooms={marking.tool === 'move'} shift={shifts[at(side, i)] ?? null} onShift={move(side, i)} />;
  return <div className="grade-pages" onMouseDown={e => e.preventDefault()}>
    <div><h4>Student</h4>{student.map(viewer('student'))}</div>
    <div><h4>Key</h4>{answer.map(viewer('key'))}</div>
  </div>;
}

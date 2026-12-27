// Fills the key table with numbered questions that have no boxes yet. On a table that's already there, starts it over.
import { useState } from 'react';
import { parsePoints } from '../core/gradebook';
import { MAX_QUESTIONS } from '../core/regions';
import type { Question } from '../core/types';
import { Why, bad } from './Why';

export function KeySetup({ questions, maxPoints, onFill }: { questions: Question[]; maxPoints: Record<string, number>; onFill: (count: number, points: number | undefined) => void }) {
  // Null until typed in: shows what the table has now.
  const [count, setCount] = useState<string | null>(null); const [points, setPoints] = useState<string | null>(null); const [tried, setTried] = useState(false);
  const values = questions.map(q => maxPoints[q.id]), same = values.every(v => v === values[0]) ? values[0] : undefined;
  const countText = (count ?? String(questions.length || '')).trim(), pointsText = (points ?? String(same ?? '')).trim();
  const n = /^\d+$/.test(countText) ? Number(countText) : NaN, each = pointsText === '' ? undefined : parsePoints(pointsText);
  const countProblem = countText === '' ? tried && 'Enter how many questions there are.' : !(n >= 1 && n <= MAX_QUESTIONS) && `A whole number from 1 to ${MAX_QUESTIONS}.`;
  const pointsProblem = each === null && 'A number like 5 or 7.5, or blank.';
  return <form className="key-setup" onSubmit={e => { e.preventDefault(); setTried(true); if (!countText || countProblem || each === null) return; onFill(n, each); setCount(null); setPoints(null); setTried(false); }}>
    <label>Number of questions <input aria-label="Number of questions" inputMode="numeric" className={bad(countProblem)} value={count ?? String(questions.length || '')} onChange={e => setCount(e.target.value)} /><Why text={countProblem} /></label>
    <label>Default points <input aria-label="Default points" inputMode="decimal" placeholder="blank" className={bad(pointsProblem)} value={points ?? String(same ?? '')} onChange={e => setPoints(e.target.value)} /><Why text={pointsProblem} /></label>
    <button className={questions.length ? '' : 'primary'}>{questions.length ? 'Reset table' : 'Create table'}</button>
  </form>;
}

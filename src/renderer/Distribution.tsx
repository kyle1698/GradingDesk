// How scores are spread out, class by class, for one assignment or for final grades. One small chart per class on the
// same scale, so classes can be compared; the table above carries the same numbers. With a curve, both show before and after.
import { useState } from 'react';
import type { Curve } from '../core/curve';
import { badgeText } from './CurveFields';
import { axisTop, binOf, binSize, histogram, normalCount, summarize, type Bin, type Summary } from '../core/stats';

export type Group = { name: string; scores: { student: string; percent: number; before: number }[]; left: number; boost: string }; // left: students without a score here. boost: what the curve does to this class
const PER_POINT = 2.7, PLOT = 130, LEFT = 30, TOP = 20, ENOUGH = 5; // pixels; ENOUGH: scores needed before a normal curve means anything
const num = (n: number) => String(Math.round(n * 10) / 10), pct = (n: number) => `${num(n)}%`;

export function Distribution({ groups, leftLabel, curve }: { groups: Group[]; leftLabel: string; curve: Curve | null }) {
  const curved = !!curve;
  const all: Group = { name: 'All classes', scores: groups.flatMap(g => g.scores), left: groups.reduce((s, g) => s + g.left, 0), boost: new Set(groups.map(g => g.boost)).size === 1 ? groups[0].boost : 'varies by class' };
  const shown = groups.length > 1 ? [...groups, all] : groups; const before = all.scores.map(s => s.before), top = axisTop([...before, ...all.scores.map(s => s.percent)]), size = binSize(before);
  if (!all.scores.length) return <p>No finished scores yet.</p>;
  const peak = (g: Group) => { const v = g.scores.map(s => s.percent), s = summarize(v); return Math.max(1, ...histogram(v, top, size).map(b => b.count), ...histogram(g.scores.map(x => x.before), top, size).map(b => b.count), s && hasCurve(s) ? normalCount(s, s.mean, size) : 0); };
  const classPeak = Math.max(...groups.map(peak));
  return <div className={`distribution ${curve ? `curve-${curve.kind}` : ''}`}>
    <div className="sheet"><table><thead><tr><th>Class</th>{curved && <th>Curve</th>}<th>Scores</th><th>Mean</th><th>Median</th><th>Lowest</th><th>Highest</th><th title="Standard deviation: about two thirds of scores fall within this many points of the mean, if they're spread normally">Std. dev.</th><th>{leftLabel}</th></tr></thead>
      <tbody>{shown.map(g => { const s = summarize(g.scores.map(x => x.percent)), was = curved ? summarize(g.scores.map(x => x.before)) : null; return <tr key={g.name}><th scope="row">{g.name}</th>{curved && <td>{g.boost}</td>}<td>{g.scores.length}</td>{s ? (['mean', 'median', 'min', 'max'] as const).map(k => <td key={k}>{pct(s[k])}{was && <small> was {pct(was[k])}</small>}</td>) : <td colSpan={4} className="muted">No finished scores</td>}<td>{s && num(s.sd)}{was && <small> was {num(was.sd)}</small>}</td><td>{g.left}</td></tr>; })}</tbody></table></div>
    {curved && <div className="legend"><span><i className="was" /> Before the curve</span><span><i /> {badgeText(curve)}</span></div>}
    <div className="charts">{shown.map(g => <Chart key={g.name} g={g} curved={curved} top={top} size={size} peak={g === all ? peak(all) : classPeak} />)}</div>
    <p className="muted">Bars: students per {size} points. Dashed line: mean{curved && ' after the curve'}. Smooth line: a normal distribution with the same mean and spread, shown from {ENOUGH} scores up; with a small class, expect the bars to differ from it.</p>
  </div>;
}
const hasCurve = (s: Summary) => s.n >= ENOUGH && s.sd > 0;

function Chart({ g, curved, top, size, peak }: { g: Group; curved: boolean; top: number; size: number; peak: number }) {
  const [over, setOver] = useState<number | null>(null);
  const values = g.scores.map(s => s.percent), s = summarize(values), bins = histogram(values, top, size), was = histogram(g.scores.map(s => s.before), top, size), slot = size * PER_POINT;
  const step = [1, 2, 5, 10, 20, 50, 100].find(n => peak / n <= 4) ?? 200, yTop = Math.ceil(peak / step) * step, width = top * PER_POINT;
  const x = (v: number) => LEFT + v * PER_POINT, y = (c: number) => TOP + PLOT - c / yTop * PLOT, bottom = y(0);
  const curve = s && hasCurve(s) ? Array.from({ length: top * 2 + 1 }, (_, i) => `${i ? 'L' : 'M'}${x(i / 2).toFixed(1)} ${y(normalCount(s, i / 2, size)).toFixed(1)}`).join('') : '';
  const bar = (b: Bin, inset: number) => { const h = b.count / yTop * PLOT, r = Math.min(4, h), l = x(b.from) + inset, w = slot - 2 * inset; return `M${l} ${bottom}V${bottom - h + r}Q${l} ${bottom - h} ${l + r} ${bottom - h}H${l + w - r}Q${l + w} ${bottom - h} ${l + w} ${bottom - h + r}V${bottom}Z`; };
  const who = (i: number) => g.scores.filter(p => binOf(p.percent, size) === i || i === bins.length - 1 && p.percent === top).map(p => p.student);
  const label = (i: number) => `${bins[i].from}–${bins[i].to}%: ${bins[i].count} student(s)${curved ? `, ${was[i].count} before the curve` : ''}`;
  return <figure><figcaption><b>{g.name}</b> <small>{g.scores.length} score(s)</small></figcaption>
    <svg width={LEFT + width + 12} height={bottom + 34} role="group" aria-label={`Scores for ${g.name}`}>
      {Array.from({ length: yTop / step + 1 }, (_, i) => i * step).map(c => <g key={c}><line className="grid" x1={LEFT} x2={LEFT + width} y1={y(c)} y2={y(c)} /><text x={LEFT - 6} y={y(c) + 4} textAnchor="end">{c}</text></g>)}
      {curved && was.map((b, i) => b.count > 0 && <path key={i} className="bar was" d={bar(b, 1.5)} />)}
      {bins.map((b, i) => b.count > 0 && <path key={i} className={`bar ${over === i ? 'over' : ''}`} d={bar(b, curved ? slot * 0.28 : 1.5)} />)}
      {s && <><line className="mean" x1={x(s.mean)} x2={x(s.mean)} y1={TOP - 4} y2={bottom} /><text className="strong" x={Math.min(LEFT + width - 34, Math.max(LEFT + 34, x(s.mean)))} y={11} textAnchor="middle">Mean {pct(s.mean)}</text></>}
      {curve && <path className="curve" d={curve} />}
      {Array.from({ length: Math.floor(top / 20) + 1 }, (_, i) => i * 20).map(v => <text key={v} x={x(v)} y={bottom + 15} textAnchor="middle">{v}{v + 20 > top && '%'}</text>)}
      {bins.map((b, i) => <rect key={i} className="hit" x={x(b.from)} y={TOP} width={slot} height={PLOT} tabIndex={b.count || curved && was[i].count ? 0 : -1} role="img" aria-label={label(i)} onPointerEnter={() => setOver(i)} onPointerLeave={() => setOver(null)} onFocus={() => setOver(i)} onBlur={() => setOver(null)} />)}
    </svg>
    {over !== null && (bins[over].count > 0 || curved && was[over].count > 0) && <div className="tip" style={{ left: Math.min(x(bins[over].from), LEFT + width - 150), top: bottom + 40 }}><b>{bins[over].count} student(s)</b> {bins[over].from}–{bins[over].to}%{curved && `, ${was[over].count} before`}<br /><small>{who(over).slice(0, 12).join(', ')}{who(over).length > 12 && ` and ${who(over).length - 12} more`}</small></div>}
  </figure>;
}

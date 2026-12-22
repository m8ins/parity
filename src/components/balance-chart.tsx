'use client';

import { useState } from 'react';
import { shiftDate } from '@/lib/billing-period';
import { balanceWords, euro, longDay } from '@/lib/outcome';
import type { CostPoint } from '@/lib/payment-plan';

const month = (date: string) => new Intl.DateTimeFormat('de-DE', { month: 'short', timeZone: 'UTC' }).format(new Date(date)).replace('.', '');

/** Costs over the billing period against the line its payments cover. The gap at
 * the end is the balance: below the line money comes back, above it is due. */
export function BalanceChart({ series, covered }: { series: CostPoint[]; covered: number }) {
  const [active, setActive] = useState<number | null>(null);
  const first = Date.parse(series[0].date), last = series[series.length - 1];
  // The series ends the morning after the billing year, like the readings do.
  const lastDay = shiftDate(last.date, -1);
  const span = Date.parse(last.date) - first;
  const top = Math.max(last.cost, covered, 1) * 1.06;
  const x = (point: CostPoint) => (Date.parse(point.date) - first) / span * 100;
  const y = (value: number) => 100 - value / top * 100;
  const line = (points: CostPoint[]) => points.map(point => `${x(point).toFixed(2)},${y(point.cost).toFixed(2)}`).join(' ');
  const from = series.findIndex(point => point.measured), to = series.findLastIndex(point => point.measured);
  const now = series[to];
  const estimated = from < 0 ? [series] : [series.slice(0, from + 1), series.slice(to)];
  const { amount, word } = balanceWords(covered - last.cost);
  // Four labels at most, always on the first of a month.
  const months = series.filter(point => point.date.endsWith('-01') && point !== last);
  const step = Math.ceil(months.length / 4);
  const point = active === null ? null : series[active];

  const follow = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = (event.clientX - box.left) / box.width * 100;
    setActive(series.reduce((best, candidate, index) => Math.abs(x(candidate) - at) < Math.abs(x(series[best]) - at) ? index : best, 0));
  };

  return <div className="balance-chart">
    <div className="balance-chart-plot" onPointerMove={follow} onPointerDown={follow} onPointerLeave={() => setActive(null)}>
      <svg role="img" viewBox="0 0 100 100" preserveAspectRatio="none"
        aria-label={`Kosten von ${longDay(series[0].date)} bis ${longDay(lastDay)}: am Ende ${euro(last.cost)}. Die Abschläge decken ${euro(covered)}, das ergibt ${amount} ${word}.`}>
        <line data-line="base" x1="0" y1="100" x2="100" y2="100" />
        {point && <line data-line="cursor" x1={x(point)} x2={x(point)} y1="0" y2="100" />}
        <line data-line="covered" x1="0" x2="100" y1={y(covered)} y2={y(covered)} />
        {to > from && <polyline data-line="cost" points={line(series.slice(from, to + 1))} />}
        {estimated.map((points, index) => points.length > 1 && <polyline key={index} data-line="forecast" points={line(points)} />)}
        <line data-line="gap" className={covered < last.cost ? 'due' : 'refund'} x1="100" x2="100" y1={y(last.cost)} y2={y(covered)} />
      </svg>
      {/* The curve starts at zero, so the space below the line is free on the left. */}
      <span className="balance-chart-covered" aria-hidden="true" style={{ top: `${y(covered)}%`, transform: y(covered) > 80 ? 'translateY(-100%)' : undefined }}>Abschläge decken {euro(covered)}</span>
      {now && now !== last && <span className="balance-chart-dot" style={{ left: `${x(now)}%`, top: `${y(now.cost)}%` }} />}
      {point && <div className="balance-chart-tip" style={x(point) > 50 ? { right: `${100 - x(point)}%`, marginRight: '.5rem' } : { left: `${x(point)}%`, marginLeft: '.5rem' }}>
        <strong>{longDay(point === last ? lastDay : point.date)}</strong>
        <span><span>Kosten{point.measured ? '' : ', geschätzt'}</span>{euro(point.cost)}</span>
      </div>}
    </div>
    <div className="balance-chart-end" aria-hidden="true">
      <span style={{ top: `${y(last.cost)}%` }}>{last.measured ? 'Kosten' : 'Prognose'}<br />{euro(last.cost)}{last.measured ? '' : ' Kosten'}</span>
    </div>
    <div className="balance-chart-months" aria-hidden="true">
      {months.filter((_, index) => index % step === 0).map(item => <span key={item.date} style={{ left: `${x(item)}%` }}>{month(item.date)}</span>)}
    </div>
  </div>;
}

/** Small screens: the balance as distance from zero, half the axis is one third of the year's costs. */
export function BalanceAxis({ balance, cost }: { balance: number; cost: number }) {
  const width = Math.min(50, Math.abs(balance) / Math.max(cost / 3, 1) * 50);
  const { amount, word } = balanceWords(balance);
  return <div className="balance-axis" role="img" aria-label={`${amount} ${word}, gemessen an null`}>
    {Math.round(balance) !== 0 && <span className={balance < 0 ? 'balance-due' : 'balance-refund'} style={{ width: `${Math.max(width, 1)}%` }} />}
  </div>;
}

export function Balance({ value }: { value: number }) {
  const { amount, word } = balanceWords(value);
  return <><span className="balance-amount" data-word={word}>{amount}</span> <span>{word}</span></>;
}

'use client';

import { useState } from 'react';
import { balanceWords, euro } from '@/lib/outcome';
import type { BalancePoint } from '@/lib/payment-plan';

const month = (date: string) => new Intl.DateTimeFormat('de-DE', { month: 'short', timeZone: 'UTC' }).format(new Date(date)).replace('.', '');
const day = (date: string) => new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(date));

/** Costs against payments over the billing period. The gap at the end is the balance. */
export function BalanceChart({ series }: { series: BalancePoint[] }) {
  const [active, setActive] = useState<number | null>(null);
  const first = Date.parse(series[0].date), last = series[series.length - 1];
  const span = Date.parse(last.date) - first;
  const top = Math.max(last.cost, last.paid, 1) * 1.06;
  const x = (point: BalancePoint) => (Date.parse(point.date) - first) / span * 100;
  const y = (value: number) => 100 - value / top * 100;
  const line = (points: BalancePoint[], key: 'cost' | 'paid') => points.map(point => `${x(point).toFixed(2)},${y(point[key]).toFixed(2)}`).join(' ');
  const measured = series.filter(point => point.measured);
  const forecast = series.slice(Math.max(0, measured.length - 1));
  const now = measured.at(-1);
  const due = last.paid < last.cost;
  const { amount, word } = balanceWords(last.paid - last.cost);
  // End labels move apart when both lines finish close together.
  const near = Math.abs(y(last.cost) - y(last.paid)) < 12;
  const label = (value: number, upper: boolean) => ({ top: `${y(value)}%`, transform: `translateY(${upper ? near ? '-105%' : '-85%' : '-5%'})` });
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
        aria-label={`Kosten und Abschläge von ${day(series[0].date)} bis ${day(last.date)}. Kosten ${euro(last.cost)}, Abschläge ${euro(last.paid)}, am Ende ${amount} ${word}.`}>
        <line data-line="base" x1="0" y1="100" x2="100" y2="100" />
        {point && <line data-line="cursor" x1={x(point)} x2={x(point)} y1="0" y2="100" />}
        <polyline data-line="paid" points={line(series, 'paid')} />
        {measured.length > 1 && <polyline data-line="cost" points={line(measured, 'cost')} />}
        {forecast.length > 1 && <polyline data-line="forecast" points={line(forecast, 'cost')} />}
        <line data-line="gap" className={due ? 'due' : 'refund'} x1="100" x2="100" y1={y(last.cost)} y2={y(last.paid)} />
      </svg>
      {now && forecast.length > 1 && <span className="balance-chart-dot" style={{ left: `${x(now)}%`, top: `${y(now.cost)}%` }} />}
      {point && <div className="balance-chart-tip" style={x(point) > 50 ? { right: `${100 - x(point)}%`, marginRight: '.5rem' } : { left: `${x(point)}%`, marginLeft: '.5rem' }}>
        <strong>{day(point.date)}{point.measured ? '' : ', geschätzt'}</strong>
        <span><span>Kosten</span>{euro(point.cost)}</span>
        <span><span>Abschläge</span>{euro(point.paid)}</span>
      </div>}
    </div>
    <div className="balance-chart-ends" aria-hidden="true">
      <span style={label(last.cost, due)}>Kosten<br />{euro(last.cost)}</span>
      <span style={label(last.paid, !due)}>Abschläge<br />{euro(last.paid)}</span>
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
  return <><span className="balance-amount">{amount}</span> <span>{word}</span></>;
}

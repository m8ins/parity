import { activeRate, type ProjectionResult } from './calculations';
import type { Conditions } from './types';

export interface PaymentPlan {
  /** Abschlag in effect at `asOf`. */
  current: number;
  /** Abschlag already recorded for `changeFrom`, if it differs from `current`. */
  upcoming: number | null;
  /** The Abschlag that applies from `changeFrom` on as things stand. */
  recorded: number;
  /** The earliest date a changed Abschlag can start. */
  changeFrom: string;
  /** Whole euros that settle the year at ±0, or null when the Abschlag suffices. */
  recommended: number | null;
  /** Conditions stored after `changeFrom`. They end a newly entered Abschlag again. */
  later: { from: string; abschlag: number }[];
  /** Expected balance if `amount` applies from `changeFrom` until the period ends. */
  balance: (amount: number) => number;
}

/** What a different Abschlag would change. Null when costs or payments are unknown
 * or too little of the period is left to change it. */
export function paymentPlan(rates: Conditions[], projection: ProjectionResult | null, asOf: string): PaymentPlan | null {
  const change = projection?.paymentChange;
  const cost = projection?.projectedYearlyCost;
  if (!change || cost == null || projection!.difference === null) return null;
  const atChange = activeRate(rates, change.from)?.abschlag;
  if (atChange == null) return null;
  const end = projection!.chartData.at(-1)!.date.slice(0, 10);
  const current = activeRate(rates, asOf)?.abschlag ?? atChange;
  return {
    current, upcoming: atChange === current ? null : atChange, recorded: atChange, changeFrom: change.from,
    // A shortfall below half a euro already reads as even.
    recommended: Math.round(projection!.difference!) < 0 ? projection!.recommendedMonthlyPayment : null,
    // Prices change independently: only a different payment ends the entered one.
    later: rates.filter(rate => rate.effective_from > change.from && rate.effective_from < end && rate.abschlag !== null)
      .map(rate => ({ from: rate.effective_from, abschlag: rate.abschlag! })).sort((a, b) => a.from.localeCompare(b.from))
      .filter((rate, index, all) => rate.abschlag !== (index ? all[index - 1].abschlag : atChange)),
    balance: amount => change.paidBefore + amount * change.monthsLeft - cost,
  };
}

export interface CostPoint { date: string; cost: number; measured: boolean }

/** Cumulated costs for the chart. Only the time between readings counts as measured. */
export function costSeries({ projectedYearlyCost, chartData, basisStart, basisEnd }: ProjectionResult): CostPoint[] | null {
  if (projectedYearlyCost === null) return null;
  return chartData.map(({ date, cost }) => {
    const day = date.slice(0, 10);
    return { date: day, cost, measured: day >= basisStart && day <= basisEnd };
  });
}

/** Usage the forecast expects between two dates in kWh, or null outside the forecast. */
export function expectedUsage(projection: ProjectionResult | null, from: string, to: string): number | null {
  if (!projection) return null;
  const at = (date: string) => {
    const time = Date.parse(date);
    const after = projection.chartData.findIndex(point => Date.parse(point.date) >= time);
    const next = projection.chartData[after];
    if (!next || next.projected === null) return null;
    if (Date.parse(next.date) === time) return next.projected;
    const previous = projection.chartData[after - 1];
    if (!previous || previous.projected === null) return null;
    return previous.projected + (next.projected - previous.projected) *
      (time - Date.parse(previous.date)) / (Date.parse(next.date) - Date.parse(previous.date));
  };
  const start = at(from), end = at(to);
  return start === null || end === null ? null : end - start;
}

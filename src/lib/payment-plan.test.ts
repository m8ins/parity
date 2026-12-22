import { describe, expect, it } from 'vitest';
import { calculateProjection } from './calculations';
import { costSeries, expectedUsage, paymentPlan } from './payment-plan';
import { checkReading } from './reading-check';
import { understandingFixture } from './understanding-fixture';

const asOf = '2026-11-16';
const { meter, data } = understandingFixture('electricity');
const contract = data.contracts[0], rates = data.ratesByContract[contract.id];
const projection = calculateProjection(meter, contract, data.readings, rates, asOf)!;

describe('payment plan', () => {
  it('agrees with the projection for the current Abschlag and settles with the recommended one', () => {
    const plan = paymentPlan(rates, projection, asOf)!;
    expect(plan.balance(plan.current)).toBeCloseTo(projection.difference!, 6);
    expect(plan.balance(plan.recommended!)).toBeGreaterThanOrEqual(0);
    expect(plan.balance(plan.recommended! - 1)).toBeLessThan(0);
  });
  it('ends the cost curve on the projected total and marks only the time between readings as measured', () => {
    const series = costSeries(projection)!;
    expect(series.at(-1)!.cost).toBeCloseTo(projection.projectedYearlyCost!, 6);
    expect(series.find(point => point.date === '2026-11-01')!.measured).toBe(true);
    expect(series.at(-1)!.measured).toBe(false);
    const late = calculateProjection(meter, contract, data.readings.slice(2), rates, asOf)!;
    expect(costSeries(late)!.find(point => point.date === '2026-02-01')!.measured).toBe(false);
  });
  it('expects nothing outside the forecast', () => {
    expect(expectedUsage(projection, '2026-04-01', '2026-11-01')).toBeCloseTo(2140, 0);
    expect(expectedUsage(projection, '2025-04-01', '2026-11-01')).toBeNull();
    expect(expectedUsage(null, '2026-04-01', '2026-11-01')).toBeNull();
  });
});
describe('reading check', () => {
  const check = (value: string, date = asOf) => checkReading(meter, data, date, value);
  it('accepts usual usage and previews the forecast', () => {
    expect(check('6.840')).toMatchObject({ value: 6840, problem: null, usage: '+150 kWh, wie üblich', forecast: expect.stringMatching(/^Neue Prognose: /) });
  });
  it.each([['6.680', 'confirm'], ['9.000', 'confirm'], ['abc', 'error']])('questions %s', (value, kind) => {
    expect(check(value).problem?.kind).toBe(kind);
  });
  it('measures a reading against the year it belongs to', () => {
    const next = { ...contract, id: 'next', period_start: '2027-01-01', period_end: '2028-01-01' };
    const later = { ...data, contracts: [next, ...data.contracts], ratesByContract: { ...data.ratesByContract, next: rates } };
    expect(checkReading(meter, later, '2026-12-20', '60.000').problem?.kind).toBe('confirm');
  });
  it('respects later readings and an existing reading on the same day', () => {
    expect(check('6.700', '2026-10-01').problem?.text).toMatch(/späterer Stand|späteren Stand/);
    expect(check('6.690', '2026-11-01').problem?.kind).toBe('confirm');
  });
});

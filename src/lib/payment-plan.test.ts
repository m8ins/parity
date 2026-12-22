import { describe, expect, it } from 'vitest';
import { calculateProjection } from './calculations';
import { balanceSeries, expectedUsage, paymentPlan } from './payment-plan';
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
  it('ends the chart on the projected totals, also while trying another amount', () => {
    const last = balanceSeries(contract, rates, projection, asOf)!.at(-1)!;
    expect(last.paid - last.cost).toBeCloseTo(projection.difference!, 6);
    const plan = paymentPlan(rates, projection, asOf)!;
    const tried = balanceSeries(contract, rates, projection, asOf, { amount: 200, from: plan.changeFrom })!.at(-1)!;
    expect(tried.paid - tried.cost).toBeCloseTo(plan.balance(200), 6);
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
  it.each([['6.680', 'error'], ['9.000', 'confirm'], ['abc', 'error']])('questions %s', (value, kind) => {
    expect(check(value).problem?.kind).toBe(kind);
  });
  it('respects later readings and an existing reading on the same day', () => {
    expect(check('6.700', '2026-10-01').problem?.text).toMatch(/späterer Stand|späteren Stand/);
    expect(check('6.690', '2026-11-01').problem?.kind).toBe('error');
  });
});

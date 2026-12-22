import { describe, expect, it } from 'vitest';
import { calculateProjection } from './calculations';
import { understandingFixture } from './understanding-fixture';
import type { Conditions, Contract, Reading } from './types';

const fixture = understandingFixture();
const meter = fixture.meter;
const year: Contract = { ...fixture.data.contracts[0], period_start: '2025-01-01', period_end: '2026-01-01' };
// 10 kWh a day at 0.30 € plus 10 € a month: 3650 × 0.30 + 120 = 1215 € a year.
const rate = (abschlag: number, effective_from = '2025-01-01'): Conditions =>
  ({ ...fixture.data.ratesByContract['period-current'][0], effective_from, grundpreis: 10, arbeitspreis: 30, abschlag });
const reading = (date: string): Reading =>
  ({ id: date, meter_id: meter.id, date, value: 1000 + (Date.parse(date) - Date.parse('2025-01-01')) / 86400000 * 10, created_at: '' });
const project = (asOf: string, rates: Conditions[], contract = year) =>
  calculateProjection(meter, contract, [reading('2025-01-01'), reading(asOf)], rates, asOf)!;

describe('recommended monthly payment', () => {
  it('spreads the costs still open over the months from the next first of month', () => {
    // Paid until 30 June: 80 × 12 × 181 / 365. Left: 184 days.
    const exact = (1215 - 80 * 12 * 181 / 365) / (12 * 184 / 365);
    const result = project('2025-06-15', [rate(80)]);
    expect(result.recommendedMonthlyPayment).toBe(Math.ceil(exact));
    expect(result.paymentChange!.from).toBe('2025-07-01');
    expect(result.paymentChange!.paidBefore).toBeCloseTo(80 * 12 * 181 / 365, 8);
    expect(result.paymentChange!.monthsLeft).toBeCloseTo(12 * 184 / 365, 8);
  });
  it('ends the year at zero or just above when the advice is followed', () => {
    for (const asOf of ['2025-01-31', '2025-03-10', '2025-06-15', '2025-10-31', '2025-11-20']) {
      const { recommendedMonthlyPayment: amount, paymentChange } = project(asOf, [rate(80)]);
      const followed = project(asOf, [rate(80), rate(amount!, paymentChange!.from)]);
      expect(followed.difference).toBeGreaterThanOrEqual(0);
      expect(followed.difference).toBeLessThan(12);
      expect(followed.recommendedMonthlyPayment).toBeNull();
    }
  });
  it('never advises to lower a payment that suffices', () => {
    const result = project('2025-06-15', [rate(150)]);
    expect(result.difference).toBeGreaterThan(0);
    expect(result.recommendedMonthlyPayment).toBeNull();
  });
  it('counts an increase that is already entered', () => {
    expect(project('2025-06-15', [rate(80), rate(150, '2025-09-01')]).recommendedMonthlyPayment).toBeNull();
  });
  it('evens out only when later stored payments are replaced too', () => {
    const later = rate(110, '2025-11-01');
    const { recommendedMonthlyPayment: amount, paymentChange } = project('2025-06-15', [rate(80), later]);
    const entered = [rate(80), rate(amount!, paymentChange!.from)];
    // The later entry still ends the new payment, so the same advice stands.
    expect(project('2025-06-15', [...entered, later]).recommendedMonthlyPayment).toBe(amount);
    expect(project('2025-06-15', [...entered, { ...later, abschlag: amount! }]).difference).toBeGreaterThanOrEqual(0);
  });
  it('gives no advice once no full month is left or the payment is unknown', () => {
    const late = project('2025-12-05', [rate(80)]);
    expect(late.difference).toBeLessThan(0);
    expect(late.recommendedMonthlyPayment).toBeNull();
    expect(late.paymentChange).toBeNull();
    expect(project('2025-06-15', [rate(NaN)]).recommendedMonthlyPayment).toBeNull();
  });
  it('covers the assumed year of an open period', () => {
    expect(project('2025-06-15', [rate(80)], { ...year, period_end: undefined }).recommendedMonthlyPayment)
      .toEqual(project('2025-06-15', [rate(80)]).recommendedMonthlyPayment);
  });
});

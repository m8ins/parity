import { describe, expect, it } from 'vitest';
import { calculateProjection, estimateWindow } from './calculations';
import { projectWithAllReadings } from './projection-fixture';
import type { Conditions, Contract, Meter, Reading } from './types';

const meter = (type: Meter['type']): Meter => ({ id: 'm', user_id: 'u', name: 'Test', type, created_at: '', updated_at: '' });
const period = (period_start: string, period_end?: string): Contract => ({ id: 'c', meter_id: 'm', period_start, period_end });
const rate = (props: Partial<Conditions>): Conditions => ({ effective_from: '2020-01-01', grundpreis: 10, arbeitspreis: 30, abschlag: 100, umrechnungsfaktor: 1, ...props });
const reading = (date: string, value: number): Reading => ({ id: `${date}-${value}`, meter_id: 'm', date, value, created_at: '' });
const month = (year: number, index: number) => new Date(Date.UTC(year, index, 1)).toISOString().slice(0, 10);
/** Monthly readings from the first of a month, adding one usage value per month. */
const monthly = (year: number, firstMonth: number, usage: number[], start = 1000) => {
  let value = start;
  return [reading(month(year, firstMonth), value), ...usage.map((used, i) => reading(month(year, firstMonth + i + 1), value += used))];
};

describe('gas estimates across the seasons', () => {
  // m³ from April to March: almost no summer usage, unlike the generic profile.
  const usage = [29, 7, 2, 2, 3, 18, 65, 145, 200, 220, 190, 130];
  const gas = rate({ grundpreis: 9.9, arbeitspreis: 9.33, abschlag: 85, umrechnungsfaktor: 10 });
  const current = period('2025-04-01', '2026-04-01');
  const lastYear = usage.map(used => used * 0.94);
  const differences = (history: Reading[]) => {
    const readings = monthly(2025, 3, usage, history.at(-1)?.value ?? 1000);
    return usage.map((_, i) => projectWithAllReadings(meter('gas'), current, [...history.slice(0, -1), ...readings.slice(0, i + 2)], [gas])!.difference);
  };

  it('does not turn a summer refund into a winter payment when last year is known', () => {
    const values = differences(monthly(2024, 3, lastYear)) as number[];
    expect(values.at(-1)).toBeCloseTo(1020 - 118.8 - 10110 * 0.0933, 6); // about -42 €
    expect(Math.max(...values) - Math.min(...values)).toBeLessThan(60);
  });
  it('stays moderate when only the previous annual total is known', () => {
    const annual = lastYear.reduce((sum, used) => sum + used, 0);
    const values = differences([reading('2024-04-01', 1000), reading('2025-04-01', 1000 + annual)]) as number[];
    expect(values[4]).toBeCloseTo(125, 0); // 430 kWh measured + 83 % of 9503 kWh
    expect(Math.max(...values)).toBeLessThan(170);
  });
  it('withholds an estimate until half of the heating season is measured', () => {
    const values = differences([]);
    expect(values.slice(0, 9).every(value => value === null)).toBe(true); // up to 1 January
    expect(values.slice(9).every(value => value !== null)).toBe(true);
    const summer = projectWithAllReadings(meter('gas'), current, monthly(2025, 3, usage.slice(0, 5)), [gas])!;
    expect(summer.projectedYearlyConsumption).toBeNull();
    expect(summer.recommendedMonthlyPayment).toBeNull();
    expect(summer.chartData.every(point => point.projected === null)).toBe(true);
  });
  it('follows reduced usage when last year is only known as one total', () => {
    const annual = usage.reduce((sum, used) => sum + used, 0);
    const estimate = (factor: number) => projectWithAllReadings(meter('gas'), current,
      [reading('2024-04-01', 1000), ...monthly(2025, 3, usage.slice(0, 9).map(used => used * factor), 1000 + annual)], [gas])!;
    const remaining = (factor: number) => estimate(factor).projectedYearlyConsumption! - usage.slice(0, 9).reduce((sum, used) => sum + used * factor * 10, 0);
    expect(remaining(0.5)).toBeLessThan(remaining(1) * 0.8);
  });
  it('estimates a finished summer period whose closing reading is a few days early', () => {
    const readings = [reading('2026-04-01', 1000), reading('2026-07-29', 1040)];
    const summer = projectWithAllReadings(meter('gas'), period('2026-04-01', '2026-08-01'), readings, [gas])!;
    expect(summer.projectedYearlyConsumption).toBeGreaterThan(400);
    expect(summer.projectedYearlyConsumption).toBeLessThan(410);
    expect(summer.difference).not.toBeNull();
    const early = projectWithAllReadings(meter('gas'), period('2026-04-01', '2026-08-01'), [readings[0], reading('2026-06-01', 1036)], [gas])!;
    expect(early.projectedYearlyConsumption).toBeNull();
  });
  it('keeps last winter when a reading was saved twice', () => {
    const history = monthly(2024, 3, lastYear), readings = [...history, ...monthly(2025, 3, usage.slice(0, 3), history.at(-1)!.value).slice(1)];
    const twice = [...readings, { ...readings[11], id: 'again' }];
    expect(projectWithAllReadings(meter('gas'), current, twice, [gas])).toEqual(projectWithAllReadings(meter('gas'), current, readings, [gas]));
  });
  it('does not mistake last winter for a replaced meter after a summer without usage', () => {
    const readings = [reading('2024-10-01', 1000), reading('2025-04-01', 1900), ...monthly(2025, 4, [0, 0, 1, 0], 1901)];
    expect(projectWithAllReadings(meter('gas'), current, readings, [gas])!.basisStart).toBe('2024-10-01');
  });
  it('follows a colder winter in steps', () => {
    const cold = usage.map((used, i) => i >= 7 ? used * 1.2 : used);
    const history = monthly(2024, 3, usage);
    const readings = monthly(2025, 3, cold, history.at(-1)!.value);
    const totals = [7, 8, 9, 10, 11, 12].map(n => projectWithAllReadings(meter('gas'), current, [...history.slice(0, -1), ...readings.slice(0, n + 1)], [gas])!.projectedYearlyConsumption!);
    expect(totals[0]).toBeCloseTo(10110, 6);
    expect(totals.at(-1)).toBeCloseTo(cold.reduce((sum, used) => sum + used, 0) * 10, 6);
    totals.slice(1).forEach((total, i) => expect(total).toBeGreaterThan(totals[i]));
  });
});

describe('electricity estimates', () => {
  // 8 kWh a day until June, then 14.
  const days = [31, 28, 31, 30, 31, 30, 31, 31, 30];
  const readings = monthly(2026, 0, days.map((n, i) => n * (i < 6 ? 8 : 14)));
  const current = period('2026-01-01', '2027-01-01');
  it('follows recent usage while keeping the measured part fixed', () => {
    const result = projectWithAllReadings(meter('electricity'), current, readings, [rate({})])!;
    const remaining = (result.projectedYearlyConsumption! - (181 * 8 + 92 * 14)) / 92;
    expect(remaining).toBeGreaterThan(11.8); // the plain average would be 10
    expect(remaining).toBeLessThan(14);
  });
  it('estimates a new period from earlier readings before its second reading', () => {
    const history = monthly(2025, 0, [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31].map(n => n * 10));
    const next = projectWithAllReadings(meter('electricity'), current, history, [rate({})])!;
    expect(next.projectedYearlyConsumption).toBeCloseTo(3650, 6);
    expect(next.basis).toBe('earlier-years');
    expect(projectWithAllReadings(meter('electricity'), current, readings, [rate({})])!.basis).toBe('annual-level');
  });
  it('repeats a seasonal year without scaling it by the latest season', () => {
    const daily = [13, 13, 11, 10, 8, 7, 7, 7, 9, 11, 12, 13];
    const used = Array.from({ length: 12 }, (_, i) => daily[(8 + i) % 12] * new Date(Date.UTC(2025, 9 + i, 0)).getUTCDate());
    const result = projectWithAllReadings(meter('electricity'), current, monthly(2025, 8, used), [rate({})])!;
    expect(result.projectedYearlyConsumption).toBeCloseTo(used.reduce((sum, value) => sum + value, 0), 6);
  });
  it('ignores the jump to a replaced meter with a higher value', () => {
    const replaced = [reading('2025-11-01', 4600), reading('2025-12-01', 4900), ...monthly(2026, 0, [310, 280, 310], 20000)];
    const result = projectWithAllReadings(meter('electricity'), current, replaced, [rate({})])!;
    expect(result.basisStart).toBe('2026-01-01');
    expect(result.projectedYearlyConsumption).toBeCloseTo(3650, 6);
  });
  it('ignores history before an implausible older reading but rejects one inside the period', () => {
    const replaced = [reading('2025-01-01', 90000), reading('2025-12-01', 95000), ...readings];
    const result = projectWithAllReadings(meter('electricity'), current, replaced, [rate({})])!;
    expect(result.basisStart).toBe('2026-01-01');
    expect(projectWithAllReadings(meter('electricity'), current, [...readings, reading('2026-10-02', 5)], [rate({})])).toBeNull();
  });
});

describe('open periods', () => {
  const open = period('2025-10-18');
  it('covers the assumed year that contains today', () => {
    expect(estimateWindow(open, '2026-10-17')).toEqual({ start: '2025-10-18', end: '2026-10-18' });
    expect(estimateWindow(open, '2026-10-18')).toEqual({ start: '2026-10-18', end: '2027-10-18' });
    expect(estimateWindow(open, '2025-01-01')).toEqual({ start: '2025-10-18', end: '2026-10-18' });
    expect(estimateWindow(period('2024-02-29'), '2028-02-29')).toEqual({ start: '2028-02-29', end: '2029-03-01' });
    expect(estimateWindow(period('2025-10-18', '2026-10-18'), '2027-05-01')).toEqual({ start: '2025-10-18', end: '2026-10-18' });
  });
  it('keeps responding to new readings after the first year', () => {
    const history = monthly(2025, 9, Array(12).fill(150));
    const last = history.at(-1)!.value;
    const estimate = (used: number) => calculateProjection(meter('electricity'), open,
      [...history, reading('2026-11-01', last + used), reading('2026-12-01', last + 2 * used)], [rate({})], '2026-12-22')!;
    expect(estimate(150).chartData[0].date.slice(0, 10)).toBe('2026-10-18');
    expect(estimate(450).projectedYearlyConsumption).toBeGreaterThan(estimate(150).projectedYearlyConsumption! * 1.3);
  });
  it('ignores readings that are not known yet', () => {
    const history = monthly(2025, 9, Array(6).fill(150));
    const later = [...history, reading('2026-05-01', 9000)];
    expect(calculateProjection(meter('electricity'), open, later, [rate({})], '2026-04-10'))
      .toEqual(calculateProjection(meter('electricity'), open, history, [rate({})], '2026-04-10'));
  });
});

describe('yearly usage from the last bill', () => {
  const year = (expected_usage?: number): Contract => ({ ...period('2026-01-01', '2027-01-01'), expected_usage });
  it('forecasts from a single reading', () => {
    expect(calculateProjection(meter('electricity'), year(), [reading('2026-01-01', 1000)], [rate({})], '2026-01-05')).toBeNull();
    const result = calculateProjection(meter('electricity'), year(3650), [reading('2026-01-01', 1000)], [rate({})], '2026-01-05')!;
    expect(result.projectedYearlyConsumption).toBeCloseTo(3650, 6);
    expect(result).toMatchObject({ basis: 'stated', basisStart: '2026-01-01', basisEnd: '2026-01-01' });
  });
  it('makes a gas forecast possible in summer and converts kWh to the meter', () => {
    const summer = [reading('2026-06-01', 1000), reading('2026-07-15', 1030)], rates = [rate({ umrechnungsfaktor: 10 })];
    expect(calculateProjection(meter('gas'), year(), summer, rates, '2026-07-20')!.projectedYearlyConsumption).toBeNull();
    const usage = calculateProjection(meter('gas'), year(15000), summer, rates, '2026-07-20')!.projectedYearlyConsumption!;
    expect(usage).toBeGreaterThan(14000); expect(usage).toBeLessThan(16000);
    expect(calculateProjection(meter('gas'), year(15000), summer, [rate({ umrechnungsfaktor: null })], '2026-07-20')).toBeNull();
  });
  it('gives way to measured usage and changes nothing once a year is measured', () => {
    const half = [reading('2026-01-01', 1000), reading('2026-07-02', 1000 + 182 * 20)];
    const usage = calculateProjection(meter('electricity'), year(3650), half, [rate({})], '2026-07-02')!.projectedYearlyConsumption!;
    expect(usage).toBeGreaterThan(6000); expect(usage).toBeLessThan(7300);
    const full = [reading('2025-01-01', 1000), reading('2026-02-01', 5000)];
    expect(calculateProjection(meter('electricity'), year(99999), full, [rate({})], '2026-02-01')).toEqual(calculateProjection(meter('electricity'), year(), full, [rate({})], '2026-02-01'));
  });
});

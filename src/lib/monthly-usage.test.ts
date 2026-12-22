import { describe, expect, it } from 'vitest';
import { calculateProjection, monthlyUsage } from './calculations';
import type { Contract, Meter, Rate, Reading } from './types';

const electricity: Meter = { id: 'm', user_id: 'u', name: 'Test', type: 'electricity', created_at: '', updated_at: '' };
const gas: Meter = { ...electricity, type: 'gas' };
const period = (id: string, period_start: string, period_end?: string): Contract => ({ id, meter_id: 'm', period_start, period_end, created_at: '', updated_at: '' });
const rate = (contract_id: string, props: Partial<Rate> = {}): Rate => ({ id: contract_id, contract_id, effective_from: '2020-01-01', grundpreis: 10, arbeitspreis: 30, abschlag: 100, umrechnungsfaktor: 1, created_at: '', ...props });
const read = (values: [string, number][]): Reading[] => values.map(([date, value]) => ({ id: `${date}-${value}`, meter_id: 'm', date, value, created_at: '' }));
const today = '2027-01-10';
const months = (readings: [string, number][], contracts = [period('new', '2026-12-15'), period('old', '2025-12-15', '2026-12-15')],
  rates: Record<string, Rate[]> = { new: [rate('new', { arbeitspreis: 40 })], old: [rate('old')] }, meter = electricity) =>
  monthlyUsage(meter, contracts, rates, read(readings), today);

describe('monthlyUsage', () => {
  it('shows December in the new year, across two billing years with their own prices', () => {
    const [december, november] = months([['2026-11-01', 0], ['2026-12-01', 300], ['2027-01-01', 610]]);
    expect(december).toMatchObject({ from: '2026-12-01', to: '2027-01-01', complete: true, estimated: false });
    expect(december.consumption).toBeCloseTo(310, 8);
    // 14 days at 30 ct, 17 at 40 ct, 10 kWh each, plus 31 days of 120 € a year.
    expect(december.cost).toBeCloseTo(42 + 68 + 120 * 31 / 365, 8);
    expect(november.consumption).toBeCloseTo(300, 8);
  });
  it('marks months that only share a longer interval, but not a reading a few days beside the first', () => {
    const list = months([['2026-08-01', 0], ['2026-10-30', 900], ['2026-12-02', 1230]]);
    expect(list.map(month => [month.from, month.estimated])).toEqual([
      ['2026-12-01', false], ['2026-11-01', false], ['2026-10-01', true], ['2026-09-01', true], ['2026-08-01', true]]);
    expect(list.reduce((sum, month) => sum + month.consumption!, 0)).toBeCloseTo(1230, 8);
  });
  it('names the covered days of a partial month', () => {
    const [december] = months([['2026-12-05', 0], ['2026-12-20', 150]]);
    expect(december).toMatchObject({ from: '2026-12-05', to: '2026-12-20', complete: false, estimated: false });
  });
  it('leaves a replaced meter out instead of showing negative or absurd usage', () => {
    const lower = months([['2026-10-01', 9000], ['2026-11-01', 9300], ['2026-12-01', 5], ['2027-01-01', 315]]);
    expect(lower.map(month => month.from)).toEqual(['2026-12-01', '2026-10-01']);
    const higher = months([['2026-08-01', 100], ['2026-10-01', 710], ['2026-11-01', 50000], ['2026-12-15', 50440], ['2027-01-01', 50610]]);
    expect(higher.map(month => month.from)).toEqual(['2026-12-01', '2026-11-01', '2026-09-01', '2026-08-01']);
  });
  it('keeps usage when a price is missing, and says so when gas cannot be converted', () => {
    const readings: [string, number][] = [['2026-11-01', 0], ['2026-12-01', 100]];
    expect(months(readings, undefined, {})[0]).toMatchObject({ consumption: expect.closeTo(100, 8), cost: null });
    expect(months(readings, undefined, {}, gas)[0]).toMatchObject({ consumption: null, cost: null });
    expect(months(readings, undefined, { old: [rate('old', { umrechnungsfaktor: 10 })] }, gas)[0].consumption).toBeCloseTo(1000, 8);
  });
  it('adds up to the forecast of a measured year', () => {
    const contract = period('old', '2025-01-01', '2026-01-01'), rates = [rate('old'), rate('old', { effective_from: '2025-04-01', arbeitspreis: 35 })];
    const readings = read([['2025-01-01', 0], ['2025-06-10', 700], ['2026-01-01', 1000]]);
    const list = monthlyUsage(gas, [contract], { old: rates }, readings, today);
    const projection = calculateProjection(gas, contract, readings, rates, today)!;
    expect(list).toHaveLength(12);
    expect(list.reduce((sum, month) => sum + month.cost!, 0)).toBeCloseTo(projection.projectedYearlyCost!, 6);
    expect(projection.basis).toBeNull();
  });
  it('has nothing to show before the second reading and ignores readings from the future', () => {
    expect(months([['2026-12-01', 5]])).toEqual([]);
    expect(months([['2026-12-01', 5], ['2027-02-01', 9]])).toEqual([]);
  });
});

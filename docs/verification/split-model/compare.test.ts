// Every forecast from the old tables must equal the one from the split tables.
// PARITY_EXPORT=/path/to/export.json npx vitest run docs/verification/split-model
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { calculateProjection } from '@/lib/calculations';
import { yearConditions, type BillingYear, type ContractPrice, type SupplyContract, type YearGasFactor, type YearPayment } from '@/lib/split-model';
import type { Contract, Meter, Rate, Reading } from '@/lib/types';

interface Export {
  meters: Meter[]; readings: Reading[]; contracts: Contract[]; rates: Rate[];
  supply_contracts: SupplyContract[]; contract_prices: ContractPrice[];
  billing_years: BillingYear[]; year_payments: YearPayment[]; year_gas_factors: YearGasFactor[];
}
const file = process.env.PARITY_EXPORT;
const WEEK = 7 * 86400000;

describe.skipIf(!file)('forecasts before and after the split', () => {
  const raw = file ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const rows = <K extends keyof Export>(key: K) => (raw[key] ?? []) as Export[K];

  it('covers every billing period', () => {
    expect(rows('contracts').length).toBeGreaterThan(0);
    expect(rows('billing_years').map(year => year.id).sort()).toEqual(rows('contracts').map(period => period.id).sort());
  });

  it.each(rows('contracts').map(period => [period.id, period] as const))('period %s', (_, period) => {
    const meter = rows('meters').find(row => row.id === period.meter_id)!;
    const year = rows('billing_years').find(row => row.id === period.id)!;
    const readings = rows('readings').filter(row => row.meter_id === meter.id);
    const before = rows('rates').filter(row => row.contract_id === period.id);
    // The calculation already treats a missing amount as unknown.
    const after = yearConditions(year, rows('supply_contracts'), rows('contract_prices'), rows('year_payments'),
      rows('year_gas_factors'), meter.type === 'gas') as Rate[];
    const split: Contract = { ...period, period_start: year.starts_on, period_end: year.ends_before ?? undefined };
    expect([year.settlement_amount, year.settlement_date]).toEqual([period.settlement_amount, period.settlement_date]);
    const last = Math.max(Date.now(), ...readings.map(row => Date.parse(row.date)));
    let amounts = 0;
    for (let time = Date.parse(period.period_start); time <= last + WEEK; time += WEEK) {
      const asOf = new Date(time).toISOString().slice(0, 10);
      const expected = calculateProjection(meter, period, readings, before, asOf);
      if (expected?.difference != null) amounts++;
      expect(calculateProjection(meter, split, readings, after, asOf), asOf).toEqual(expected);
    }
    console.info(`${meter.type}, ab ${period.period_start}: ${amounts} Vergleiche mit Eurobetrag`);
  });
});

import { describe, it, expect } from 'vitest';
import { addOneYear, formatPeriodLabel, meterData } from './contracts';
import type { Contract } from './types';

const baseContract = (overrides?: Partial<Contract>): Contract => ({
  id: 'c1',
  meter_id: 'm1',
  period_start: '2024-01-01',
  period_end: '2025-01-01',
  provider: 'e.on',
  ...overrides,
});

describe('addOneYear', () => {
  it('adds a year, preserving month and day', () => {
    expect(addOneYear('2024-01-01')).toBe('2025-01-01');
    expect(addOneYear('2024-07-15')).toBe('2025-07-15');
  });
});

describe('formatPeriodLabel', () => {
  it('shows the month range and provider', () => {
    // 2024-01-01 .. 2025-01-01 (exclusive) → Jan–Dec 2024.
    expect(formatPeriodLabel(baseContract())).toBe('e.on, Januar 2024 bis Dezember 2024');
  });
  it('omits the provider when not set', () => {
    expect(formatPeriodLabel(baseContract({ provider: undefined }))).toBe(
      'Januar 2024 bis Dezember 2024',
    );
  });
  it('names a single month once', () => {
    expect(formatPeriodLabel(baseContract({ period_end: '2024-02-01', provider: undefined }))).toBe('Januar 2024');
  });
  it('says since when a period without an end runs', () => {
    const c = baseContract({
      period_start: '2025-10-18',
      period_end: undefined, // unknown end stays open
      provider: undefined,
    });
    expect(formatPeriodLabel(c)).toBe('seit Oktober 2025');
  });
});

describe('meterData', () => {
  const year = (id: string, starts_on: string, ends_before: string | null, abschlag: number) => ({ id, meter_id: 'm', starts_on, ends_before, settlement_amount: null, settlement_date: null,
    expected_usage: null, year_payments: [{ year_id: id, valid_from: starts_on, abschlag }], year_gas_factors: [] });
  const supply = { id: 's', meter_id: 'm', provider: 'e.on', starts_on: '2025-01-01', ends_before: null, contract_prices: [
    { contract_id: 's', valid_from: '2025-01-01', grundpreis: 10, arbeitspreis: 30 }, { contract_id: 's', valid_from: '2027-01-01', grundpreis: 10, arbeitspreis: 33 }] };
  const data = meterData(false, [supply], [year('a', '2025-01-01', '2026-01-01', 90), year('b', '2026-01-01', '2027-01-01', 100)], []);
  it('shows one running contract in each of its years, newest first', () => {
    expect(data.contracts.map(item => [item.id, item.provider, item.settlement_amount])).toEqual([['b', 'e.on', undefined], ['a', 'e.on', undefined]]);
    expect(data.ratesByContract.a).toEqual([{ effective_from: '2025-01-01', grundpreis: 10, arbeitspreis: 30, abschlag: 90, umrechnungsfaktor: 1 }]);
  });
  it('keeps a price for the day after the newest year, so the next year can take it over', () => {
    expect(data.ratesByContract.b.map(rate => [rate.effective_from, rate.arbeitspreis])).toEqual([['2026-01-01', 30], ['2027-01-01', 33]]);
    expect(data.entriesByContract.b.map(entry => [entry.kind, entry.valid_from])).toEqual([['price', '2025-01-01'], ['payment', '2026-01-01'], ['price', '2027-01-01']]);
  });
  it('names the price of the year before that applies again when a year loses its first one', () => {
    const prices = [{ contract_id: 's', valid_from: '2025-01-01', grundpreis: 10, arbeitspreis: 30 }, { contract_id: 's', valid_from: '2026-01-01', grundpreis: 10, arbeitspreis: 33 }];
    const { entriesByContract } = meterData(false, [{ ...supply, contract_prices: prices }], [year('a', '2025-01-01', '2026-01-01', 90), year('b', '2026-01-01', null, 100)], []);
    expect(entriesByContract.b.find(entry => entry.kind === 'price')?.fallback).toBe('2025-01-01');
    expect(entriesByContract.a.find(entry => entry.kind === 'price')).not.toHaveProperty('fallback');
  });
});

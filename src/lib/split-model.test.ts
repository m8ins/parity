import { describe, expect, it } from 'vitest';
import { yearConditions, type BillingYear, type ContractPrice, type SupplyContract } from './split-model';

const contract = (id: string, starts_on: string, ends_before: string | null = null): SupplyContract =>
  ({ id, meter_id: 'meter', provider: id, starts_on, ends_before });
const price = (contract_id: string, valid_from: string, arbeitspreis: number | null): ContractPrice =>
  ({ contract_id, valid_from, grundpreis: arbeitspreis === null ? null : 10, arbeitspreis });
const year: BillingYear = { id: 'year', meter_id: 'meter', starts_on: '2026-01-01', ends_before: '2027-01-01', settlement_amount: null, settlement_date: null, expected_usage: null };
const payments = [{ year_id: 'year', valid_from: '2026-01-01', abschlag: 100 }, { year_id: 'year', valid_from: '2026-06-01', abschlag: 120 }];
const summary = (rows: ReturnType<typeof yearConditions>) => rows.map(row => [row.effective_from, row.arbeitspreis, row.abschlag, row.umrechnungsfaktor]);

describe('yearConditions', () => {
  it('carries the price of a contract that began in an earlier year', () => {
    const rows = yearConditions(year, [contract('a', '2024-01-01')], [price('a', '2024-01-01', 30), price('a', '2025-07-01', 33)], payments, [], false);
    expect(summary(rows)).toEqual([['2026-01-01', 33, 100, 1], ['2026-06-01', 33, 120, 1]]);
  });
  it('ignores prices from after the year and from other contracts', () => {
    const rows = yearConditions(year, [contract('old', '2024-01-01', '2026-01-01'), contract('a', '2026-01-01')],
      [price('old', '2024-01-01', 99), price('a', '2026-01-01', 30), price('a', '2027-01-01', 40)], payments.slice(0, 1), [], false);
    expect(summary(rows)).toEqual([['2026-01-01', 30, 100, 1]]);
  });
  it('does not carry a price past the end of its contract', () => {
    const rows = yearConditions(year, [contract('old', '2025-01-01', '2026-03-01'), contract('new', '2026-04-01')],
      [price('old', '2025-01-01', 30), price('new', '2026-05-01', 28)], payments.slice(0, 1), [], false);
    expect(rows.map(row => [row.effective_from, row.arbeitspreis])).toEqual([['2026-01-01', 30], ['2026-03-01', null], ['2026-04-01', null], ['2026-05-01', 28]]);
  });
  it('keeps unknown prices, payments and gas factors unknown', () => {
    const rows = yearConditions(year, [contract('a', '2025-01-01')], [price('a', '2025-01-01', 30), price('a', '2026-01-01', null), price('a', '2026-02-01', 32)],
      [], [{ year_id: 'year', valid_from: '2026-02-01', umrechnungsfaktor: 10.4 }], true);
    expect(summary(rows)).toEqual([['2026-01-01', null, null, null], ['2026-02-01', 32, null, 10.4]]);
  });
  it('covers an open year without an end', () => {
    const rows = yearConditions({ ...year, ends_before: null }, [contract('a', '2026-01-01')], [price('a', '2026-01-01', 30), price('a', '2027-03-01', 31)], payments, [], false);
    expect(rows.map(row => row.effective_from)).toEqual(['2026-01-01', '2026-06-01', '2027-03-01']);
  });
});

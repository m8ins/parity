import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { saveYear, writeFailure, yearErrors, yearTarget, yearValues, type YearState } from './billing-year';
import type { Contract, Rate } from './types';

const period: Contract = { id: 'p', meter_id: 'm', period_start: '2025-01-01', period_end: '2026-01-01', provider: 'Alt', settlement_amount: -12.5, settlement_date: '2026-02-01', created_at: '', updated_at: '' };
const rate = { id: 'r', contract_id: 'p', effective_from: '2025-01-01' } as Rate;
const errors = (change: object, contracts = [period], rates = [rate]) => yearErrors(period, contracts, rates, { ...yearValues(period), ...change }, '2026-03-01');

describe('billing year', () => {
  it('sees no change in untouched values', () => {
    expect(yearTarget(period, yearValues(period))).toEqual({});
    expect(errors({})).toEqual({});
  });
  it('translates the form into stored values', () => {
    expect(yearTarget(period, { ...yearValues(period), lastDay: '2025-11-30', provider: ' ', kind: 'refund' })).toEqual({ ends_before: '2025-12-01', provider: null, settlement_amount: 12.5 });
  });
  it('checks the neighbouring years, the prices and the billing date', () => {
    const before = { ...period, id: 'b', period_start: '2024-01-01', period_end: '2025-01-01' }, after = { ...period, id: 'a', period_start: '2026-01-01', period_end: undefined };
    expect(errors({ start: '2024-12-01' }, [after, period, before]).start).toContain('Das Jahr davor geht bis');
    expect(errors({ start: '2025-02-01' }).start).toContain('Preise und Abschlag gelten schon ab');
    expect(errors({ start: '' }).start).toBeTruthy();
    expect(errors({ lastDay: '2024-12-31' }).lastDay).toContain('nach dem Beginn');
    expect(errors({ lastDay: '2026-01-01' }, [after, period]).lastDay).toContain('Das nächste Jahr beginnt schon');
    expect(errors({ date: '2026-03-02' }).date).toBeTruthy();
    expect(errors({ amount: '1x' }).amount).toContain('Nur Ziffern');
  });
  it('takes any typed day without failing and lets untouched gaps be', () => {
    expect(yearTarget(period, { ...yearValues(period), lastDay: '20261-01-01' })).toEqual({ ends_before: '20261-01-01' });
    expect(errors({ lastDay: '20261-01-01' }).lastDay).toBeTruthy();
    const gaps = { ...period, period_end: undefined, settlement_date: undefined };
    const check = (change: object) => yearErrors(gaps, [gaps], [rate], { ...yearValues(gaps), ...change }, '2026-03-01');
    expect(check({ provider: 'Neu' })).toEqual({});
    expect(Object.keys(check({ amount: '20' }))).toEqual(['lastDay', 'date']);
  });
  it.each<[string, Partial<YearState>, string[]]>([
    ['earlier', { starts_on: '2024-12-01', ends_before: '2024-12-20', settlement_date: '2024-12-15' }, ['save_billing_period_details', 'set_billing_period_end', 'save_billing_settlement']],
    ['later', { starts_on: '2026-02-10', ends_before: '2027-01-01', settlement_date: '2026-02-20' }, ['set_billing_period_end', 'save_billing_settlement', 'save_billing_period_details']],
  ])('moves an %s start in an order the database accepts', async (_, target, order) => {
    let row = period;
    const rpc = vi.fn(async (name: string, args: Record<string, string>) => {
      if (name === 'set_billing_period_end') row = { ...row, period_end: args.p_end };
      if (name === 'save_billing_period_details') row = { ...row, period_start: args.p_start };
      if (name === 'save_billing_settlement') row = { ...row, settlement_date: args.p_date };
      const fits = row.period_start < row.period_end! && row.period_start <= row.settlement_date!;
      return fits ? { data: row, error: null } : { data: null, error: { code: '22023' } };
    });
    const saved = await saveYear({ rpc } as unknown as SupabaseClient, period, target);
    expect(rpc.mock.calls.map(call => call[0])).toEqual(order);
    expect(saved).toMatchObject({ period_start: target.starts_on, period_end: target.ends_before, settlement_date: target.settlement_date, settlement_amount: -12.5 });
  });
  it('tells a refusal from an open outcome', () => {
    expect(['40001', '22023', undefined].map(code => writeFailure({ code }))).toEqual(['changed', 'rejected', 'uncertain']);
  });
});

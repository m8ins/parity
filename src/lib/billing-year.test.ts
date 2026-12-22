import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { saveYear, writeFailure, yearErrors, yearTarget, yearValues } from './billing-year';
import type { Contract, ValueEntry } from './types';

const period: Contract = { id: 'p', meter_id: 'm', period_start: '2025-01-01', period_end: '2026-01-01', provider: 'Alt', settlement_amount: -12.5, settlement_date: '2026-02-01' };
const payment = (valid_from: string): ValueEntry => ({ kind: 'payment', valid_from, values: { abschlag: 100 } });
const errors = (change: object, contracts = [period], entries = [payment('2025-01-01')]) => yearErrors(period, contracts, entries, { ...yearValues(period), ...change }, '2026-03-01');

describe('billing year', () => {
  it('sees no change in untouched values', () => {
    expect(yearTarget(period, yearValues(period))).toEqual({});
    expect(errors({})).toEqual({});
  });
  it('translates the form into stored values', () => {
    expect(yearTarget(period, { ...yearValues(period), lastDay: '2025-11-30', provider: ' ', kind: 'refund' })).toEqual({ ends_before: '2025-12-01', provider: null, settlement_amount: 12.5 });
    expect(yearTarget(period, { ...yearValues(period), usage: '14.500' })).toEqual({ expected_usage: 14500 });
    expect(yearTarget({ ...period, expected_usage: 14500 }, { ...yearValues(period), usage: '' })).toEqual({ expected_usage: null });
  });
  it('checks the neighbouring years, the prices and the billing date', () => {
    const before = { ...period, id: 'b', period_start: '2024-01-01', period_end: '2025-01-01' }, after = { ...period, id: 'a', period_start: '2026-01-01', period_end: undefined };
    expect(errors({ start: '2024-12-01' }, [after, period, before]).start).toContain('Das Jahr davor geht bis');
    expect(errors({ start: '2025-02-01' })).toEqual({});
    expect(errors({ start: '2025-02-01' }, [period], [payment('2025-01-01'), payment('2025-01-20')]).start).toContain('ist schon eine Änderung eingetragen');
    const price = (valid_from: string): ValueEntry => ({ kind: 'price', valid_from, values: { grundpreis: 10, arbeitspreis: 30 } });
    expect(errors({ start: '2025-02-01' }, [period], [price('2025-01-01'), price('2025-01-20')]).start).toBeTruthy();
    expect(errors({ start: '2025-02-01' }, [period], [price('2024-01-01'), price('2025-01-20')])).toEqual({});
    expect(errors({ start: '' }).start).toBeTruthy();
    expect(errors({ lastDay: '2024-12-31' }).lastDay).toContain('nach dem Beginn');
    expect(errors({ lastDay: '2026-01-01' }, [after, period]).lastDay).toContain('Das nächste Jahr beginnt schon');
    expect(errors({ date: '2026-03-02' }).date).toBeTruthy();
    for (const usage of ['0', 'viel']) expect(errors({ usage }).usage).toBeTruthy();
    expect(errors({ amount: '1x' }).amount).toContain('Nur Ziffern');
  });
  it('takes any typed day without failing and lets untouched gaps be', () => {
    expect(yearTarget(period, { ...yearValues(period), lastDay: '20261-01-01' })).toEqual({ ends_before: '20261-01-01' });
    expect(errors({ lastDay: '20261-01-01' }).lastDay).toBeTruthy();
    const gaps = { ...period, period_end: undefined, settlement_date: undefined };
    const check = (change: object) => yearErrors(gaps, [gaps], [], { ...yearValues(gaps), ...change }, '2026-03-01');
    expect(check({ provider: 'Neu' })).toEqual({});
    expect(Object.keys(check({ amount: '20' }))).toEqual(['lastDay', 'date']);
  });
  it('sends one request with the whole target and returns what is stored', async () => {
    const rpc = vi.fn(async (_: string, args: { p_expected: object; p_target: object }) => ({ data: { ...args.p_expected, ...args.p_target }, error: null }));
    const saved = await saveYear({ rpc } as unknown as SupabaseClient, period, { starts_on: '2025-02-01', provider: null });
    expect(rpc).toHaveBeenCalledExactlyOnceWith('save_billing_year', { p_year_id: 'p', p_target: { starts_on: '2025-02-01', provider: null },
      p_expected: { starts_on: '2025-01-01', ends_before: '2026-01-01', provider: 'Alt', settlement_amount: -12.5, settlement_date: '2026-02-01', expected_usage: null } });
    expect(saved).toEqual({ ...period, period_start: '2025-02-01', provider: undefined });
  });
  it('tells a refusal from an open outcome', () => {
    expect(['40001', '22023', undefined].map(code => writeFailure({ code }))).toEqual(['changed', 'rejected', 'uncertain']);
  });
});

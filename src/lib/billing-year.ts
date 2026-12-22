import type { SupabaseClient } from '@supabase/supabase-js';
import type { Contract } from './types';

/** A billing year's own data. The provider is that of the contract it begins with. */
export interface YearState {
  starts_on: string; /** Exclusive. */ ends_before: string | null; provider: string | null;
  settlement_amount: number | null; settlement_date: string | null; expected_usage: number | null;
}
const yearState = (period: Contract): YearState => ({
  starts_on: period.period_start, ends_before: period.period_end ?? null, provider: period.provider ?? null,
  settlement_amount: period.settlement_amount ?? null, settlement_date: period.settlement_date ?? null, expected_usage: period.expected_usage ?? null,
});

/** Stores exact target values, so repeating a call whose answer was lost is safe.
 * Throws the database's error; its code tells a refusal from an open outcome. */
export async function saveYear(client: SupabaseClient, period: Contract, target: Partial<YearState>): Promise<Contract> {
  const { data, error } = await client.rpc('save_billing_year', { p_year_id: period.id, p_expected: yearState(period), p_target: target });
  if (error || !data) throw error ?? new Error('Keine Speicherbestätigung');
  const saved = data as YearState;
  return { ...period, period_start: saved.starts_on, period_end: saved.ends_before ?? undefined, provider: saved.provider ?? undefined,
    settlement_amount: saved.settlement_amount ?? undefined, settlement_date: saved.settlement_date ?? undefined, expected_usage: saved.expected_usage ?? undefined };
}

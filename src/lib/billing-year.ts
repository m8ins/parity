import type { SupabaseClient } from '@supabase/supabase-js';
import { rejectedWriteCodes } from './condition-request';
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

export const toContract = (identity: Pick<Contract, 'id' | 'meter_id' | 'supply_id'>, year: YearState): Contract => ({
  ...identity, period_start: year.starts_on, period_end: year.ends_before ?? undefined, provider: year.provider ?? undefined,
  settlement_amount: year.settlement_amount ?? undefined, settlement_date: year.settlement_date ?? undefined, expected_usage: year.expected_usage ?? undefined,
});

/** What a failed write means. `changed`: someone else was faster. `uncertain`: it may have been saved. */
export type WriteFailure = 'changed' | 'rejected' | 'uncertain';
export function writeFailure(error: unknown): WriteFailure {
  const code = (error as { code?: string } | null)?.code ?? '';
  return code === '40001' ? 'changed' : rejectedWriteCodes.includes(code) ? 'rejected' : 'uncertain';
}

/** Stores exact target values, so repeating a call whose answer was lost is safe.
 * Throws the database's error; its code tells a refusal from an open outcome. */
export async function saveYear(client: SupabaseClient, period: Contract, target: Partial<YearState>): Promise<Contract> {
  const { data, error } = await client.rpc('save_billing_year', { p_year_id: period.id, p_expected: yearState(period), p_target: target });
  if (error || !data) throw error ?? new Error('Keine Speicherbestätigung');
  const { id, meter_id, supply_id } = period;
  return toContract({ id, meter_id, supply_id }, data as YearState);
}

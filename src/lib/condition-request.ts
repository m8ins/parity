import type { SupabaseClient } from '@supabase/supabase-js';
import { conditionPayload, conditionValues, type ConditionPayload, type ConditionValues } from './conditions';
import { formatReading } from './readings';
import { activeRate } from './calculations';
import type { Contract, Rate } from './types';

export type ConditionDraft = { requestId: string; payload: ConditionPayload; values: ConditionValues };
export const conditionStorageKey = (userId: string, contractId: string) => `parity:conditions:${userId}:${contractId}`;
/** Structured rejections: the transaction is known to have rolled back. */
export const rejectedConditionCodes = ['22023', '23505', '42501', '40001', '28000', '22P02', '22008'];

/** Same prices, new Abschlag from `from` on. An entry on that very day is corrected. */
export function abschlagDraft(contract: Contract, rates: Rate[], amount: number, from: string, gas: boolean): ConditionDraft {
  const sameDay = rates.find(rate => rate.effective_from === from);
  const values = { ...conditionValues(activeRate(rates, from)), abschlag: formatReading(amount) };
  return { requestId: crypto.randomUUID(), values,
    payload: conditionPayload(contract, rates, sameDay ? 'correct' : 'create', from, values, gas, sameDay?.id) };
}

export type ConditionResult = { status: 'saved'; rates: Rate[] } | { status: 'rejected'; code: string } | { status: 'uncertain' | 'blocked' | 'storage' };

/** Sends one draft and keeps it in session storage until the outcome is known, so
 * a repeat never creates a second entry. Shares its key with the full editor,
 * which can pick up an unconfirmed draft after a reload. */
export async function sendConditionDraft(client: SupabaseClient, key: string, draft: ConditionDraft): Promise<ConditionResult> {
  try {
    const stored = sessionStorage.getItem(key);
    if (stored && JSON.parse(stored).requestId !== draft.requestId) return { status: 'blocked' };
    sessionStorage.setItem(key, JSON.stringify(draft));
  } catch { return { status: 'storage' }; }
  const forget = () => { try { sessionStorage.removeItem(key); } catch { /* the same request stays safe to repeat */ } };
  try {
    const { data, error } = await client.rpc('change_conditions', { p_request_id: draft.requestId, p_payload: draft.payload });
    if (error && rejectedConditionCodes.includes(error.code)) { forget(); return { status: 'rejected', code: error.code }; }
    if (error || !data?.confirmed || !Array.isArray(data.rates)) return { status: 'uncertain' };
    forget();
    return { status: 'saved', rates: data.rates as Rate[] };
  } catch { return { status: 'uncertain' }; }
}

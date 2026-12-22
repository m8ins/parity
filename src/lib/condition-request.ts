import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChangePayload } from './conditions';

export type ChangeDraft = { requestId: string; payload: ChangePayload };
export const changeDraft = (payload: ChangePayload): ChangeDraft => ({ requestId: crypto.randomUUID(), payload });
export const changeStorageKey = (userId: string, yearId: string) => `parity:change:${userId}:${yearId}`;
/** Structured rejections: the transaction is known to have rolled back. */
export const rejectedConditionCodes = ['22023', '23502', '23505', '23514', '42501', '40001', '28000', '22P02', '22007', '22008'];

export type ChangeResult = { status: 'saved' | 'uncertain' | 'blocked' | 'storage' } | { status: 'rejected'; code: string };

/** Sends one draft and keeps it in session storage until the outcome is known, so
 * a repeat never creates a second entry. Every editor of a year shares the key and
 * can pick up an unconfirmed draft after a reload. */
export async function sendChange(client: SupabaseClient, key: string, draft: ChangeDraft): Promise<ChangeResult> {
  try {
    const stored = sessionStorage.getItem(key);
    if (stored && JSON.parse(stored).requestId !== draft.requestId) return { status: 'blocked' };
    sessionStorage.setItem(key, JSON.stringify(draft));
  } catch { return { status: 'storage' }; }
  const forget = () => { try { sessionStorage.removeItem(key); } catch { /* the same request stays safe to repeat */ } };
  try {
    const { data, error } = await client.rpc('change_year_value', { p_request_id: draft.requestId, p_payload: draft.payload });
    if (error && rejectedConditionCodes.includes(error.code)) { forget(); return { status: 'rejected', code: error.code }; }
    if (error || !data) return { status: 'uncertain' };
    forget();
    return { status: 'saved' };
  } catch { return { status: 'uncertain' }; }
}

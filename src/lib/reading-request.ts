import type { SupabaseClient } from '@supabase/supabase-js';
import { readingSchema } from './readings';

export interface ReadingDraft {
  requestId: string;
  payload: { meter_id: string; date: string; value: number };
  displayValue: string;
}
/** Errors after which the transaction is known to have rolled back. */
export const rejectedCodes = ['22023', '22007', '22008', '22P02', '23502'];
const storageKey = (userId: string, meterId: string) => `parity:reading:${userId}:${meterId}`;

/** An unconfirmed request from an earlier attempt. Throws when it is unreadable,
 * because sending anything then could record the same reading twice. */
export function loadReadingDraft(userId: string, meterId: string): ReadingDraft | null {
  const raw = sessionStorage.getItem(storageKey(userId, meterId));
  if (!raw) return null;
  const draft = JSON.parse(raw);
  if (typeof draft.requestId !== 'string' || !draft.requestId || draft.payload?.meter_id !== meterId || typeof draft.displayValue !== 'string') throw new Error('Invalid reading request');
  const parsed = readingSchema.safeParse({ date: draft.payload.date, value: draft.displayValue });
  if (!parsed.success || parsed.data.value !== draft.payload.value) throw new Error('Invalid reading request');
  return draft;
}

export function discardReadingDraft(userId: string, meterId: string) {
  sessionStorage.removeItem(storageKey(userId, meterId));
}

/** Whether requests can be kept for a safe repeat at all. */
export function storageAvailable() {
  const probe = 'parity:probe';
  try { sessionStorage.setItem(probe, probe); sessionStorage.removeItem(probe); return true; } catch { return false; }
}

export type ReadingResult = { status: 'saved' | 'rejected' | 'uncertain' | 'storage' };

/** Stores the exact request first, so a lost answer can be repeated with the same
 * id. The draft stays until the reading is confirmed or explicitly discarded. */
export async function sendReading(client: SupabaseClient, userId: string, draft: ReadingDraft): Promise<ReadingResult> {
  try { sessionStorage.setItem(storageKey(userId, draft.payload.meter_id), JSON.stringify(draft)); }
  catch { return { status: 'storage' }; }
  try {
    const session = await client.auth.getUser();
    if (session.error || session.data.user?.id !== userId) return { status: 'uncertain' };
    const { data, error } = await client.rpc('record_reading', { p_request_id: draft.requestId, p_payload: draft.payload });
    if (error && rejectedCodes.includes(error.code)) return { status: 'rejected' };
    if (error || !data) return { status: 'uncertain' };
    // A failed local cleanup must never turn a confirmed commit into a new insert.
    try { discardReadingDraft(userId, draft.payload.meter_id); } catch { /* same key remains safe */ }
    return { status: 'saved' };
  } catch { return { status: 'uncertain' }; }
}

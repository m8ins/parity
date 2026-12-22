import type { SupabaseClient } from '@supabase/supabase-js';
import { continuationErrors, continuationPayload, settlementPayload, type ContinuationInput } from './billing-actions';
import { inclusiveEnd, periodIsFinished, shiftDate } from './billing-period';
import { activeRate, estimateWindow } from './calculations';
import { conditionValues, type ConditionValues } from './conditions';
import { setupNumber } from './meter-setup';
import { periodOutcome, type PeriodOutcome } from './outcome';
import { discardReadingDraft, sendReading, type ReadingDraft } from './reading-request';
import type { Contract, Meter, MeterData, Rate, Reading } from './types';

/** `result`: the bill is not entered yet. `next`: it is, but no year follows. */
export type SettleStep = 'result' | 'next';
export const isNewestPeriod = (period: Contract, contracts: Contract[]) => contracts.every(other => other.period_start <= period.period_start);

/** What is left to do for a billing year. Saved data alone decides, so the flow
 * can be left after either step and picked up again later, on any device. */
export function settleStep(period: Contract, contracts: Contract[], today: string): SettleStep | null {
  if (period.settlement_amount == null) return periodIsFinished(period, today) || (!period.period_end && period.period_start < today) ? 'result' : null;
  return periodIsFinished(period, today) && isNewestPeriod(period, contracts) ? 'next' : null;
}
/** An open period never ends on its own. After its first year a bill can be there. */
export const openYearElapsed = (period: Contract, today: string) => !period.period_end && estimateWindow(period, today).start > period.period_start;
export const settleAddress = (meterId: string, periodId: string) => `/meter/${meterId}/abrechnung?period=${periodId}`;

/** The last day the bill covers, or a year from the start while that is open. Empty: still ahead. */
export function initialLastDay(period: Contract, today: string) {
  if (period.period_end) return inclusiveEnd(period);
  const { end } = estimateWindow(period, period.period_start);
  return end <= today ? shiftDate(end, -1) : '';
}

/** What Parity calculates for the year once the closing reading is known. */
export function settledForecast(meter: Meter, period: Contract, end: string, readings: Reading[], rates: Rate[], today: string, closing: number | null) {
  const known = closing === null ? readings : [...readings, { id: 'closing', meter_id: meter.id, date: end, value: closing, created_at: '' }];
  return periodOutcome(meter, { ...period, period_end: end }, known, rates, today).balance;
}

const laterRates = (rates: Rate[], start: string) => rates.filter(rate => rate.effective_from > start).sort((a, b) => a.effective_from.localeCompare(b.effective_from));

export interface NextYear {
  start: string;
  /** Exclusive; null while a stored change lies behind the first year. */ end: string | null;
  /** Prices and payments already stored for later. They move along. */ later: Rate[];
}
export function nextYear(period: Contract, rates: Rate[]): NextYear {
  const start = period.period_end!, later = laterRates(rates, start);
  const { end } = estimateWindow({ ...period, period_start: start, period_end: undefined }, start);
  return { start, end: later.some(rate => rate.effective_from >= end) ? null : end, later };
}
export const nextValues = (period: Contract, rates: Rate[]) => conditionValues(activeRate(rates, period.period_end!));

function continuation(period: Contract, rates: Rate[], values: ConditionValues): ContinuationInput {
  const { start, end, later } = nextYear(period, rates);
  // The start follows the settled year directly; only stored later changes need the server's confirmation.
  return { start, end: end ? shiftDate(end, -1) : '', provider: period.provider ?? '', values, confirmBoundary: later.length > 0 };
}
export function nextErrors(period: Contract, contracts: Contract[], rates: Rate[], values: ConditionValues, gas: boolean) {
  const errors = continuationErrors(period, contracts, rates, continuation(period, rates, values), gas);
  const price = setupNumber(values.arbeitspreis);
  if (price > 0 && price < 1) errors.arbeitspreis = 'Bitte in Cent angeben, nicht in Euro.';
  return errors;
}

/** The new year with these values, and the whole-euro payment that evens it out
 * (null when stored later changes make it no longer one payment for twelve months). */
export function nextOutcome(meter: Meter, period: Contract, readings: Reading[], rates: Rate[], values: ConditionValues, today: string): { outcome: PeriodOutcome; even: number | null } {
  const { start, end, later } = nextYear(period, rates), id = 'next';
  const first: Rate = { id, contract_id: id, effective_from: start, created_at: '', grundpreis: setupNumber(values.grundpreis), arbeitspreis: setupNumber(values.arbeitspreis),
    abschlag: setupNumber(values.abschlag), umrechnungsfaktor: meter.type === 'gas' ? setupNumber(values.umrechnungsfaktor) : 1 };
  const outcome = periodOutcome(meter, { ...period, id, period_start: start, period_end: end ?? undefined, settlement_amount: undefined }, readings, [first, ...later], today);
  const cost = outcome.projection?.projectedYearlyCost;
  return { outcome, even: cost != null && !later.length ? Math.ceil(cost / 12) : null };
}

export interface ResultRequest { period: Contract; /** Exclusive. */ end: string; reading: ReadingDraft | null; amount: number; date: string }
export interface NextRequest { requestId: string; period: Contract; payload: ReturnType<typeof continuationPayload> }
export type SaveFailure = 'changed' | 'rejected' | 'uncertain' | 'unsent' | 'storage';

/** Codes after which the database has certainly kept nothing. */
const refused = ['22023', '22008', '22P02', '23505', '42501', '28000'];
const failure = (error: { code?: string } | null): SaveFailure =>
  error?.code === '40001' ? 'changed' : refused.includes(error?.code ?? '') ? 'rejected' : 'uncertain';
async function signedIn(client: SupabaseClient, userId: string) {
  try {
    const { data, error } = await client.auth.getUser();
    return !error && data.user?.id === userId;
  } catch { return false; }
}

/** `period` and `reading` tell what is already saved when a later part fails. */
export type ResultSaved = { status: 'saved' | SaveFailure; period: Contract; readingSaved: boolean };

/** Saves the last day, the closing reading and the result, one after the other.
 * Each part names its exact target, so repeating the same request is always safe. */
export async function saveResult(client: SupabaseClient, userId: string, request: ResultRequest, repeated = false): Promise<ResultSaved> {
  let period = request.period, readingSaved = false;
  const stop = (status: ResultSaved['status']): ResultSaved => ({ status, period, readingSaved });
  if (!await signedIn(client, userId)) return stop(repeated ? 'uncertain' : 'unsent');
  try {
    if (period.period_end !== request.end) {
      const { data, error } = await client.rpc('set_billing_period_end', { p_period_id: period.id, p_expected_start: period.period_start, p_expected_end: period.period_end ?? null, p_end: request.end });
      if (error || !data?.id) return stop(failure(error));
      period = data;
    }
    if (request.reading) {
      const { status } = await sendReading(client, userId, request.reading);
      if (status === 'rejected') try { discardReadingDraft(userId, period.meter_id); } catch { /* storage stays unavailable */ }
      if (status !== 'saved') return stop(status);
      readingSaved = true;
    }
    const { data, error } = await client.rpc('save_billing_settlement', settlementPayload(period, request.amount, request.date));
    if (error || !data?.id) return stop(failure(error));
    period = data;
    return stop('saved');
  } catch { return stop('uncertain'); }
}

export const nextRequest = (period: Contract, contracts: Contract[], rates: Rate[], values: ConditionValues, gas: boolean): NextRequest =>
  ({ requestId: crypto.randomUUID(), period, payload: continuationPayload(period, contracts, rates, continuation(period, rates, values), gas) });

/** Starts the next year. The server accepts one successor per year, so even a new
 * request after a reload cannot create a second one. */
export async function saveNext(client: SupabaseClient, userId: string, request: NextRequest, repeated = false): Promise<'saved' | SaveFailure> {
  if (!await signedIn(client, userId)) return repeated ? 'uncertain' : 'unsent';
  try {
    const { data, error } = await client.rpc('continue_billing_period', { p_request_id: request.requestId, p_payload: request.payload });
    return error || !data?.confirmed ? failure(error) : 'saved';
  } catch { return 'uncertain'; }
}

/** The billing year to settle: the asked one, otherwise the newest. */
export const settlePeriod = (data: MeterData, id?: string) => id === undefined ? data.contracts[0] : data.contracts.find(period => period.id === id);

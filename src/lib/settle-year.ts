import type { SupabaseClient } from '@supabase/supabase-js';
import { continuationErrors, continuationPayload, type ContinuationInput, type ContinuationPayload } from './billing-actions';
import { periodIsFinished, shiftDate } from './billing-period';
import { saveYear } from './billing-year';
import { activeRate, estimateWindow, roundUpEuro } from './calculations';
import { rejectedConditionCodes } from './condition-request';
import { conditionNumbers, conditionValues, laterEntries, withEntries, type ConditionValues } from './conditions';
import { periodOutcome, type PeriodOutcome } from './outcome';
import { discardReadingDraft, sendReading, type ReadingDraft } from './reading-request';
import type { Conditions, Contract, Meter, MeterData, Reading, ValueEntry } from './types';

/** `result`: the bill is not entered yet. `next`: it is, but no year follows. */
export type SettleStep = 'result' | 'next';
export const isNewestPeriod = (period: Contract, contracts: Contract[]) => contracts.every(other => other.period_start <= period.period_start);

/** What is left to do for a billing year. Saved data alone decides, so the flow
 * can be left after either step and picked up again later, on any device. */
export function settleStep(period: Contract, contracts: Contract[], today: string): SettleStep | null {
  // An open period never ends on its own. After its first year a bill can be there.
  const over = period.period_end ? periodIsFinished(period, today) : estimateWindow(period, today).start > period.period_start;
  if (period.settlement_amount == null) return over ? 'result' : null;
  return period.period_end && over && isNewestPeriod(period, contracts) ? 'next' : null;
}
/** Link to that step, for every place that offers it. */
export function settleAction(period: Contract | null, contracts: Contract[], today: string) {
  const step = period && settleStep(period, contracts, today);
  return step && { href: `/meter/${period.meter_id}/abrechnung?period=${period.id}`, label: step === 'next' ? 'Neues Jahr starten' : 'Abrechnung eintragen' };
}

/** The last day the bill covers, or a year from the start while that is open. */
export const initialLastDay = (period: Contract) => shiftDate(estimateWindow(period, period.period_start).end, -1);

/** What Parity calculates for the year once the closing reading is known. */
export function settledForecast(meter: Meter, period: Contract, end: string, readings: Reading[], rates: Conditions[], today: string, closing: number | null) {
  const known = closing === null ? readings : [...readings, { id: 'closing', meter_id: meter.id, date: end, value: closing, created_at: '' }];
  return periodOutcome(meter, { ...period, period_end: end }, known, rates, today).balance;
}

export interface NextYear {
  start: string;
  /** Exclusive; null while a stored change lies behind the first year. */ end: string | null;
  /** Prices and payments already stored for later. They move along. */ later: ValueEntry[];
}
export function nextYear(period: Contract, entries: ValueEntry[]): NextYear {
  const start = period.period_end!, later = laterEntries(entries, start);
  const { end } = estimateWindow({ ...period, period_start: start, period_end: undefined }, start);
  return { start, end: later.some(entry => entry.valid_from >= end) ? null : end, later };
}
export const nextValues = (period: Contract, rates: Conditions[]) => conditionValues(activeRate(rates, period.period_end!));

function continuation(period: Contract, entries: ValueEntry[], values: ConditionValues): ContinuationInput {
  const { start, end } = nextYear(period, entries);
  // The form names the later changes that move along, so nothing is left to confirm.
  return { start, end: end ? shiftDate(end, -1) : '', provider: period.provider ?? '', values, confirmBoundary: true };
}
export const nextErrors = (period: Contract, contracts: Contract[], entries: ValueEntry[], values: ConditionValues, gas: boolean) =>
  continuationErrors(period, contracts, entries, continuation(period, entries, values), gas);

/** The new year with these values, and the whole-euro payment that evens it out
 * (null when stored later changes make it no longer one payment for twelve months). */
export function nextOutcome(meter: Meter, period: Contract, readings: Reading[], entries: ValueEntry[], values: ConditionValues, today: string): { outcome: PeriodOutcome; even: number | null } {
  const { start, end, later } = nextYear(period, entries);
  const rates = withEntries({ effective_from: start, ...conditionNumbers(values, meter.type === 'gas') }, later);
  const outcome = periodOutcome(meter, { id: 'next', meter_id: meter.id, period_start: start, period_end: end ?? undefined }, readings, rates, today);
  const cost = outcome.projection?.projectedYearlyCost;
  return { outcome, even: cost != null && !later.length ? roundUpEuro(cost / 12) : null };
}

export interface ResultRequest { period: Contract; /** Exclusive. */ end: string; reading: ReadingDraft | null; amount: number; date: string }
export interface NextRequest { requestId: string; period: Contract; payload: ContinuationPayload }
export type SaveFailure = 'changed' | 'rejected' | 'uncertain' | 'unsent' | 'storage';

const failure = (error: { code?: string } | null): SaveFailure =>
  error?.code === '40001' ? 'changed' : rejectedConditionCodes.includes(error?.code ?? '') ? 'rejected' : 'uncertain';
async function signedIn(client: SupabaseClient, userId: string) {
  try {
    const { data, error } = await client.auth.getUser();
    return !error && data.user?.id === userId;
  } catch { return false; }
}

/** `period` and `reading` tell what is already saved when a later part fails. */
export type ResultSaved = { status: 'saved' | SaveFailure; period: Contract; readingSaved: boolean };

/** Saves the closing reading, then the last day together with the result.
 * Each part names its exact target, so repeating the same request is always safe. */
export async function saveResult(client: SupabaseClient, userId: string, request: ResultRequest, repeated = false): Promise<ResultSaved> {
  let period = request.period, readingSaved = false;
  const stop = (status: ResultSaved['status']): ResultSaved => ({ status, period, readingSaved });
  if (!await signedIn(client, userId)) return stop(repeated ? 'uncertain' : 'unsent');
  try {
    if (request.reading) {
      const { status } = await sendReading(client, userId, request.reading);
      if (status === 'rejected') try { discardReadingDraft(userId, period.meter_id); } catch { /* storage stays unavailable */ }
      if (status !== 'saved') return stop(status);
      readingSaved = true;
    }
    period = await saveYear(client, period, { ends_before: request.end, settlement_amount: request.amount, settlement_date: request.date });
    return stop('saved');
  } catch (error) { return stop(failure(error as { code?: string })); }
}

export const nextRequest = (period: Contract, entries: ValueEntry[], values: ConditionValues, gas: boolean): NextRequest =>
  ({ requestId: crypto.randomUUID(), period, payload: continuationPayload(period, continuation(period, entries, values), gas) });

/** Starts the next year. The server accepts one successor per year, so even a new
 * request after a reload cannot create a second one. */
export async function saveNext(client: SupabaseClient, userId: string, request: NextRequest, repeated = false): Promise<'saved' | SaveFailure> {
  if (!await signedIn(client, userId)) return repeated ? 'uncertain' : 'unsent';
  try {
    const { data, error } = await client.rpc('start_billing_year', { p_request_id: request.requestId, p_payload: request.payload });
    return error || !data ? failure(error) : 'saved';
  } catch { return 'uncertain'; }
}

/** The billing year to settle: the asked one, otherwise the newest. */
export const settlePeriod = (data: MeterData, id?: string) => id === undefined ? data.contracts[0] : data.contracts.find(period => period.id === id);

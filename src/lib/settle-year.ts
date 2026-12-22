import type { SupabaseClient } from '@supabase/supabase-js';
import { continuationErrors, continuationPayload, type ContinuationInput, type ContinuationPayload } from './billing-actions';
import { periodIsFinished, shiftDate, validDate } from './billing-period';
import { saveYear, writeFailure, type WriteFailure } from './billing-year';
import { activeRate, estimateWindow, roundUpEuro } from './calculations';
import { conditionValues, laterRates, type ConditionValues } from './conditions';
import { formatDate } from './date-utils';
import { centPriceError, setupNumber } from './meter-setup';
import { periodOutcome, type PeriodOutcome } from './outcome';
import { discardReadingDraft, sendReading, storageAvailable, type ReadingDraft } from './reading-request';
import type { Contract, Meter, MeterData, Rate, Reading } from './types';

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

/** Link that starts the next year before the bill is there, for example with a new provider. */
export const startYearHref = (period: Contract) => `/meter/${period.meter_id}/abrechnung?period=${period.id}&start=1`;

/** The last day the bill covers, or a year from the start while that is open. */
export const initialLastDay = (period: Contract) => shiftDate(estimateWindow(period, period.period_start).end, -1);

/** What Parity calculates for the year once the closing reading is known. */
export function settledForecast(meter: Meter, period: Contract, end: string, readings: Reading[], rates: Rate[], today: string, closing: number | null) {
  const known = closing === null ? readings : [...readings, { id: 'closing', meter_id: meter.id, date: end, value: closing, created_at: '' }];
  return periodOutcome(meter, { ...period, period_end: end }, known, rates, today).balance;
}

export interface NextYear {
  /** Exclusive; null while a stored change lies behind the first year. */ end: string | null;
  /** Prices and payments already stored for later. They move along. */ later: Rate[];
}
/** The new year as entered. Its start ends the previous one where that is still open or longer. */
export interface NextInput { start: string; provider: string; values: ConditionValues }
/** A settled year is followed directly; until then the start can be chosen. */
export const startIsFixed = (period: Contract) => Boolean(period.period_end) && period.settlement_amount != null;
export function initialStart(period: Contract, today: string) {
  if (period.period_end) return period.period_end;
  const { start } = estimateWindow(period, today);
  return start > period.period_start ? start : today;
}
/** The latest start: directly after a known end, otherwise a year from now, which catches a mistyped year. */
export const latestStart = (period: Contract, today: string) => period.period_end ?? shiftDate(today, 365);
export function startError(period: Contract, start: string, today: string) {
  if (!validDate(start) || start <= period.period_start) return `Bitte einen Tag nach dem ${formatDate(period.period_start, 'de-DE')} eingeben.`;
  const latest = latestStart(period, today);
  if (start > latest) return `Bitte spätestens den ${formatDate(latest, 'de-DE')} eingeben.${period.period_end ? ' Das neue Jahr schließt direkt an.' : ''}`;
}
export function nextYear(period: Contract, rates: Rate[], start: string): NextYear {
  const later = laterRates(rates, start);
  const { end } = estimateWindow({ ...period, period_start: start, period_end: undefined }, start);
  return { end: later.some(rate => rate.effective_from >= end) ? null : end, later };
}
export const nextValues = (rates: Rate[], start: string) => conditionValues(activeRate(rates, start));

function continuation(period: Contract, rates: Rate[], { start, provider, values }: NextInput): ContinuationInput {
  const { end, later } = nextYear(period, rates, start);
  // The form names the new end of the previous year and the changes that move along.
  return { start, end: end ? shiftDate(end, -1) : '', provider, values, confirmBoundary: start !== period.period_end || later.length > 0 };
}
export function nextErrors(period: Contract, contracts: Contract[], rates: Rate[], input: NextInput, gas: boolean, today: string): ReturnType<typeof continuationErrors> {
  const start = startError(period, input.start, today);
  if (start) return { start };
  const errors = continuationErrors(period, contracts, rates, continuation(period, rates, input), gas);
  const inEuros = centPriceError(input.values.arbeitspreis);
  return inEuros ? { ...errors, arbeitspreis: inEuros } : errors;
}

/** The new year with these values, and the whole-euro payment that evens it out
 * (null when stored later changes make it no longer one payment for twelve months). */
export function nextOutcome(meter: Meter, period: Contract, readings: Reading[], rates: Rate[], { start, values }: NextInput, today: string): { outcome: PeriodOutcome; even: number | null } {
  const { end, later } = nextYear(period, rates, start), id = 'next';
  const first: Rate = { id, contract_id: id, effective_from: start, created_at: '', grundpreis: setupNumber(values.grundpreis), arbeitspreis: setupNumber(values.arbeitspreis),
    abschlag: setupNumber(values.abschlag), umrechnungsfaktor: meter.type === 'gas' ? setupNumber(values.umrechnungsfaktor) : 1 };
  const outcome = periodOutcome(meter, { ...period, id, period_start: start, period_end: end ?? undefined, settlement_amount: undefined }, readings, [first, ...later], today);
  const cost = outcome.projection?.projectedYearlyCost;
  return { outcome, even: cost != null && !later.length ? roundUpEuro(cost / 12) : null };
}

export interface ResultRequest { period: Contract; /** Exclusive. */ end: string; reading: ReadingDraft | null; amount: number; date: string }
export interface NextRequest { requestId: string; period: Contract; payload: ContinuationPayload }
export type SaveFailure = WriteFailure | 'unsent' | 'storage';
export const failures: Record<SaveFailure, string> = {
  changed: 'Der Zähler wurde inzwischen geändert. Lade die Seite neu und prüfe deine Angaben.',
  rejected: 'Die Angaben wurden abgelehnt. Prüfe sie und speichere noch einmal.',
  uncertain: 'Noch nicht bestätigt. Speichere noch einmal, es wird nichts doppelt angelegt.',
  unsent: 'Nicht gesendet. Prüfe deine Verbindung oder melde dich neu an.',
  storage: 'Dein Browser erlaubt keinen Sitzungsspeicher. Ohne ihn wird nichts gesendet.',
};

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
  // Checked first: the end of the year must not be saved while the reading cannot be sent.
  if (request.reading && !storageAvailable()) return stop(repeated ? 'uncertain' : 'storage');
  try {
    if (period.period_end !== request.end) {
      period = await saveYear(client, period, { ends_before: request.end });
    }
    if (request.reading) {
      const { status } = await sendReading(client, userId, request.reading);
      if (status === 'rejected') try { discardReadingDraft(userId, period.meter_id); } catch { /* storage stays unavailable */ }
      if (status !== 'saved') return stop(status);
      readingSaved = true;
    }
    period = await saveYear(client, period, { settlement_amount: request.amount, settlement_date: request.date });
    return stop('saved');
  } catch (error) { return stop(writeFailure(error)); }
}

export const nextRequest = (period: Contract, contracts: Contract[], rates: Rate[], input: NextInput, gas: boolean): NextRequest =>
  ({ requestId: crypto.randomUUID(), period, payload: continuationPayload(period, contracts, rates, continuation(period, rates, input), gas) });

/** Starts the next year. The server accepts one successor per year, so even a new
 * request after a reload cannot create a second one. */
export async function saveNext(client: SupabaseClient, userId: string, request: NextRequest, repeated = false): Promise<'saved' | SaveFailure> {
  if (!await signedIn(client, userId)) return repeated ? 'uncertain' : 'unsent';
  try {
    const { data, error } = await client.rpc('continue_billing_period', { p_request_id: request.requestId, p_payload: request.payload });
    return error || !data?.confirmed ? writeFailure(error) : 'saved';
  } catch { return 'uncertain'; }
}

/** The billing year to settle: the asked one, otherwise the newest. */
export const settlePeriod = (data: MeterData, id?: string) => id === undefined ? data.contracts[0] : data.contracts.find(period => period.id === id);

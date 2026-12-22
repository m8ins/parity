import type { SupabaseClient } from '@supabase/supabase-js';
import { settlementPayload } from './billing-actions';
import { exclusiveEnd, inclusiveEnd, shiftDate, validDate, validPeriodEnd } from './billing-period';
import { rejectedConditionCodes } from './condition-request';
import { formatDate } from './date-utils';
import { setupNumber } from './meter-setup';
import { formatReading } from './readings';
import type { Contract, Rate } from './types';

/** A billing year's own data. */
export interface YearState {
  starts_on: string; /** Exclusive. */ ends_before: string | null; provider: string | null;
  settlement_amount: number | null; settlement_date: string | null;
}

/** What a failed write means. `changed`: someone else was faster. `uncertain`: it may have been saved. */
export type WriteFailure = 'changed' | 'rejected' | 'uncertain';
export function writeFailure(error: unknown): WriteFailure {
  const code = (error as { code?: string } | null)?.code ?? '';
  return code === '40001' ? 'changed' : rejectedConditionCodes.includes(code) ? 'rejected' : 'uncertain';
}

/** Stores exact target values, so repeating a call whose answer was lost is safe.
 * Takes up to three writes. `onPart` gets the year after each one, as a later one can still fail.
 * Throws the database's error; its code tells a refusal from an open outcome. */
export async function saveYear(client: SupabaseClient, period: Contract, target: Partial<YearState>, onPart: (period: Contract) => void = () => {}): Promise<Contract> {
  let saved = period;
  const write = async (name: string, args: object) => {
    const { data, error } = await client.rpc(name, args);
    if (error || !data?.id) throw error ?? new Error('Keine Speicherbestätigung');
    saved = data as Contract; onPart(saved);
  };
  const details = async () => {
    if (target.starts_on === undefined && target.provider === undefined) return;
    await write('save_billing_period_details', {
      p_period_id: saved.id, p_expected: { period_start: saved.period_start, period_end: saved.period_end ?? null, provider: saved.provider ?? null },
      p_start: target.starts_on ?? saved.period_start, p_provider: target.provider === undefined ? saved.provider ?? null : target.provider,
    });
  };
  const end = async () => {
    if (target.ends_before === undefined) return;
    await write('set_billing_period_end', { p_period_id: saved.id, p_expected_start: saved.period_start, p_expected_end: saved.period_end ?? null, p_end: target.ends_before });
  };
  const settlement = async () => {
    const amount = target.settlement_amount ?? saved.settlement_amount, date = target.settlement_date ?? saved.settlement_date;
    if ((target.settlement_amount == null && target.settlement_date == null) || amount == null || !date) return;
    await write('save_billing_settlement', settlementPayload(saved, amount, date));
  };
  // A later start moves last: until then the old end or billing date could lie before it.
  const later = target.starts_on !== undefined && target.starts_on > period.period_start;
  for (const part of later ? [end, settlement, details] : [details, end, settlement]) await part();
  return saved;
}

/** The year as its form shows it. */
export interface YearValues { start: string; /** Inclusive, empty while open. */ lastDay: string; provider: string; kind: string; amount: string; date: string }
export const yearValues = (period: Contract): YearValues => {
  const sum = period.settlement_amount;
  return { start: period.period_start, lastDay: inclusiveEnd(period), provider: period.provider ?? '',
    kind: sum == null ? '' : sum < 0 ? 'due' : 'refund', amount: sum == null ? '' : formatReading(Math.abs(sum)), date: period.settlement_date ?? '' };
};

/** Only what differs from the stored year, so an untouched value is never written.
 * Runs while typing: an invalid day passes through as typed until `yearErrors` names it. */
export function yearTarget(period: Contract, values: YearValues): Partial<YearState> {
  const stored = yearValues(period), target: Partial<YearState> = {};
  if (values.start !== stored.start) target.starts_on = values.start;
  if (values.lastDay !== stored.lastDay) target.ends_before = validDate(values.lastDay) ? exclusiveEnd(values.lastDay) : values.lastDay || null;
  if (values.provider.trim() !== stored.provider.trim()) target.provider = values.provider.trim() || null;
  if (values.kind !== stored.kind || values.amount !== stored.amount) target.settlement_amount = setupNumber(values.amount) * (values.kind === 'due' ? -1 : 1);
  if (values.date !== stored.date) target.settlement_date = values.date;
  return target;
}

/** Checks what is about to be written. Gaps in older data must not block other corrections. */
export function yearErrors(period: Contract, contracts: Contract[], rates: Rate[], values: YearValues, today: string) {
  const errors: Partial<Record<keyof YearValues, string>> = {};
  const day = (date: string) => formatDate(date, 'de-DE');
  const others = contracts.filter(other => other.id !== period.id);
  const before = others.filter(other => other.period_start < period.period_start && other.period_end).map(other => other.period_end!).sort().at(-1);
  const after = others.filter(other => other.period_start > period.period_start).map(other => other.period_start).sort()[0];
  const target = yearTarget(period, values), settled = period.settlement_amount != null;
  const moved = target.starts_on !== undefined, ended = target.ends_before !== undefined, billed = target.settlement_amount !== undefined || target.settlement_date !== undefined;
  if (moved) {
    const priced = rates.map(rate => rate.effective_from).sort()[0];
    if (!validDate(values.start)) errors.start = 'Bitte einen gültigen Tag eingeben.';
    else if (values.start > period.period_start && priced && priced < values.start) errors.start = `Preise und Abschlag gelten schon ab ${day(priced)}. Später kann das Jahr nicht beginnen.`;
    else if (before && values.start < before) errors.start = `Das Jahr davor geht bis ${day(shiftDate(before, -1))}.`;
  }
  if ((moved || ended) && !validPeriodEnd(values.lastDay, values.start)) errors.lastDay = 'Bitte einen Tag nach dem Beginn eingeben.';
  else if ((ended || billed) && settled && !values.lastDay) errors.lastDay = 'Ein abgerechnetes Jahr braucht einen letzten Tag.';
  else if (ended && after && (!values.lastDay || values.lastDay >= after)) errors.lastDay = `Das nächste Jahr beginnt schon am ${day(after)}.`;
  if (billed && !Number.isFinite(setupNumber(values.amount))) errors.amount = values.amount.trim() ? 'Nur Ziffern eingeben, Nachkommastellen mit Komma.' : 'Bitte eintragen.';
  if ((billed || (moved && values.date)) && (!validDate(values.date) || values.date < values.start || values.date > today)) errors.date = 'Bitte einen Tag zwischen Beginn und heute eingeben.';
  return errors;
}

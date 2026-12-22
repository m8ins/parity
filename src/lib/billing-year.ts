import type { SupabaseClient } from '@supabase/supabase-js';
import { exclusiveEnd, inclusiveEnd, shiftDate, validDate, validPeriodEnd } from './billing-period';
import { rejectedWriteCodes } from './condition-request';
import { formatDate } from './date-utils';
import { optionalNumber, setupNumber } from './meter-setup';
import { formatReading } from './readings';
import type { Contract, ValueEntry } from './types';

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

/** The result of a bill: a payment due counts as negative. NaN while the amount is no number. */
export const billResult = (kind: string, amount: string) => setupNumber(amount) * (kind === 'due' ? -1 : 1);
export const amountError = (amount: string) => Number.isFinite(setupNumber(amount)) ? undefined : amount.trim() ? 'Nur Ziffern eingeben, Nachkommastellen mit Komma.' : 'Bitte eintragen.';

/** The year as its form shows it. */
export interface YearValues { start: string; /** Inclusive, empty while open. */ lastDay: string; provider: string; kind: string; amount: string; date: string; /** kWh. */ usage: string }
export const yearValues = (period: Contract): YearValues => {
  const sum = period.settlement_amount;
  return { start: period.period_start, lastDay: inclusiveEnd(period), provider: period.provider ?? '',
    kind: sum == null ? '' : sum < 0 ? 'due' : 'refund', amount: sum == null ? '' : formatReading(Math.abs(sum)), date: period.settlement_date ?? '',
    usage: period.expected_usage == null ? '' : formatReading(period.expected_usage) };
};

/** Only what differs from the stored year, so an untouched value is never written.
 * Runs while typing: an invalid day passes through as typed until `yearErrors` names it. */
export function yearTarget(period: Contract, values: YearValues): Partial<YearState> {
  const stored = yearValues(period), target: Partial<YearState> = {};
  if (values.start !== stored.start) target.starts_on = values.start;
  if (values.lastDay !== stored.lastDay) target.ends_before = validDate(values.lastDay) ? exclusiveEnd(values.lastDay) : values.lastDay || null;
  if (values.provider.trim() !== stored.provider.trim()) target.provider = values.provider.trim() || null;
  if (values.kind !== stored.kind || values.amount !== stored.amount) target.settlement_amount = billResult(values.kind, values.amount);
  if (values.date !== stored.date) target.settlement_date = values.date;
  if (values.usage.trim() !== stored.usage) target.expected_usage = optionalNumber(values.usage);
  return target;
}

/** Checks what is about to be written. Gaps in older data must not block other corrections. */
export function yearErrors(period: Contract, contracts: Contract[], entries: ValueEntry[], values: YearValues, today: string) {
  const errors: Partial<Record<keyof YearValues, string>> = {};
  const day = (date: string) => formatDate(date, 'de-DE');
  const others = contracts.filter(other => other.id !== period.id);
  const before = others.filter(other => other.period_start < period.period_start && other.period_end).map(other => other.period_end!).sort().at(-1);
  const after = others.filter(other => other.period_start > period.period_start).map(other => other.period_start).sort()[0];
  const target = yearTarget(period, values), settled = period.settlement_amount != null;
  const moved = target.starts_on !== undefined, ended = target.ends_before !== undefined, billed = target.settlement_amount !== undefined || target.settlement_date !== undefined;
  if (moved) {
    // What applies from the first day moves along, later changes stay where they are.
    // Prices of a contract that began earlier do not depend on where this year starts.
    const inherited = entries.some(entry => entry.kind === 'price' && entry.valid_from < period.period_start);
    const change = entries.filter(entry => entry.kind !== 'price' || !inherited).map(entry => entry.valid_from).filter(date => date > period.period_start && date <= values.start).sort()[0];
    if (!validDate(values.start)) errors.start = 'Bitte einen gültigen Tag eingeben.';
    else if (change) errors.start = `Ab ${day(change)} ist schon eine Änderung eingetragen. Das Jahr muss davor beginnen.`;
    else if (before && values.start < before) errors.start = `Das Jahr davor geht bis ${day(shiftDate(before, -1))}.`;
  }
  if ((moved || ended) && !validPeriodEnd(values.lastDay, values.start)) errors.lastDay = 'Bitte einen Tag nach dem Beginn eingeben.';
  else if ((ended || billed) && settled && !values.lastDay) errors.lastDay = 'Ein abgerechnetes Jahr braucht einen letzten Tag.';
  else if (ended && after && (!values.lastDay || values.lastDay >= after)) errors.lastDay = `Das nächste Jahr beginnt schon am ${day(after)}.`;
  const amount = billed && amountError(values.amount);
  if (amount) errors.amount = amount;
  if ((billed || (moved && values.date)) && (!validDate(values.date) || values.date < values.start || values.date > today)) errors.date = 'Bitte einen Tag zwischen Beginn und heute eingeben.';
  if (target.expected_usage != null && !(target.expected_usage > 0)) errors.usage = 'Bitte eine Zahl über 0 eingeben oder leer lassen.';
  return errors;
}

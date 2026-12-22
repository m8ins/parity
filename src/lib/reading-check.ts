import { activeRate, calculateProjection } from './calculations';
import { balanceWords, periodOutcome } from './outcome';
import { expectedUsage } from './payment-plan';
import { formatReading, readingSchema, readingUnit } from './readings';
import type { Meter, MeterData, Reading } from './types';

/** Several times the expected usage is more likely a typo than consumption. */
const UNUSUAL_FACTOR = 4;

export interface ReadingCheck {
  value: number | null;
  /** `confirm` can be accepted deliberately, `error` cannot be saved. */
  problem: { kind: 'error' | 'confirm'; text: string } | null;
  usage: string | null;
  forecast: string | null;
}

/** Checks one meter's input. Keeps the last answer, because the list asks again for
 * every meter on each keystroke and a forecast takes a few milliseconds. */
export function readingChecker(meter: Meter, data: MeterData) {
  let last: { date: string; input: string; check: ReadingCheck } | undefined;
  return (date: string, input: string) => {
    if (last?.date !== date || last.input !== input) last = { date, input, check: checkReading(meter, data, date, input) };
    return last.check;
  };
}

export const noCheck: ReadingCheck = { value: null, problem: null, usage: null, forecast: null };

export function checkReading(meter: Meter, data: MeterData, date: string, input: string): ReadingCheck {
  if (!input.trim()) return noCheck;
  const parsed = readingSchema.shape.value.safeParse(input);
  if (!parsed.success) return { ...noCheck, problem: { kind: 'error', text: 'Nur Ziffern eingeben, Nachkommastellen mit Komma.' } };
  const value = parsed.data, unit = readingUnit(meter.type);
  const sorted = [...data.readings].sort((a, b) => a.date.localeCompare(b.date));
  // All of these can be true, for example after the meter was replaced.
  const confirm = (text: string): ReadingCheck => ({ ...noCheck, value, problem: { kind: 'confirm', text } });
  if (sorted.some(reading => reading.date === date)) return confirm('Für diesen Tag gibt es schon einen Stand.');
  const before = sorted.filter(reading => reading.date < date).at(-1), after = sorted.find(reading => reading.date > date);
  if (before && value < before.value) return confirm('Kleiner als der letzte Stand. Zahlendreher?');
  if (after && value > after.value) return confirm('Größer als ein späterer Stand. Zahlendreher?');
  if (!before) return { ...noCheck, value };

  const used = value - before.value;
  // The year the usage falls into. Its closing reading is taken on the day after.
  const contract = data.contracts.find(({ period_start, period_end }) => date > period_start && (!period_end || date <= period_end)) ?? null, rates = contract ? data.ratesByContract[contract.id] ?? [] : [];
  const factor = meter.type === 'gas' ? activeRate(rates, date)?.umrechnungsfaktor : 1;
  const kwh = contract && expectedUsage(calculateProjection(meter, contract, data.readings, rates, date), before.date, date);
  const expected = kwh && factor ? kwh / factor : null;
  if (expected && used > expected * UNUSUAL_FACTOR) return confirm('Viel mehr als üblich. Zahlendreher?');
  const how = !expected ? '' : used > expected * 1.25 ? ', mehr als üblich' : used < expected * 0.75 ? ', weniger als üblich' : ', wie üblich';
  const reading: Reading = { id: 'preview', meter_id: meter.id, date, value, created_at: '' };
  const next = periodOutcome(meter, contract, [...data.readings, reading], rates, date);
  const words = next.state === 'forecast' ? balanceWords(next.balance!) : null;
  return { value, problem: null, usage: `+${formatReading(Number(used.toFixed(3)))} ${unit}${how}`,
    forecast: words && `Neue Prognose: ${words.word === 'ausgeglichen' ? 'ausgeglichen' : `${words.amount} ${words.word}`}` };
}

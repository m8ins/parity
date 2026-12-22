import { centPriceError, setupNumber } from './meter-setup';
import { formatReading } from './readings';
import type { Conditions, Contract, EntryKind, ValueEntry } from './types';

export const conditionFields = [
  { key: 'grundpreis', kind: 'price', label: 'Grundpreis', unit: '€/Monat' },
  { key: 'arbeitspreis', kind: 'price', label: 'Arbeitspreis', unit: 'ct/kWh' },
  { key: 'abschlag', kind: 'payment', label: 'Abschlag', unit: '€/Monat' },
  { key: 'umrechnungsfaktor', kind: 'factor', label: 'Umrechnungsfaktor', unit: 'kWh/m³' },
] as const satisfies { key: string; kind: EntryKind; label: string; unit: string }[];
export const kindNames: Record<EntryKind, string> = { price: 'Preise', payment: 'Abschlag', factor: 'Umrechnung' };
export type ConditionKey = typeof conditionFields[number]['key'];
/** Input texts. Empty = unknown, never 0. */
export type ConditionValues = Record<ConditionKey, string>;
export type ConditionErrors = Partial<Record<ConditionKey, string>>;

export function conditionValues(rate?: Partial<Conditions>): ConditionValues {
  return Object.fromEntries(conditionFields.map(({ key }) => [key, rate?.[key] == null ? '' : formatReading(rate[key]!)])) as ConditionValues;
}
export const optionalNumber = (value: string) => value.trim() ? setupNumber(value) : null;
/** Problems with what was typed. Empty fields are fine here. */
export function valueErrors(values: ConditionValues, keys: readonly ConditionKey[]): ConditionErrors {
  const errors: ConditionErrors = {};
  for (const key of keys) {
    const number = optionalNumber(values[key]);
    if (number === null) continue;
    if (!Number.isFinite(number)) errors[key] = 'Nur Ziffern eingeben, Nachkommastellen mit Komma.';
    else if (key === 'umrechnungsfaktor' && number === 0) errors[key] = 'Der Faktor muss größer als 0 sein.';
    else if (key === 'arbeitspreis' && centPriceError(values[key])) errors[key] = centPriceError(values[key]);
  }
  return errors;
}
/** The entered values as numbers; electricity has no factor. */
export const conditionNumbers = (values: ConditionValues, gas: boolean): Omit<Conditions, 'effective_from'> => ({
  grundpreis: optionalNumber(values.grundpreis), arbeitspreis: optionalNumber(values.arbeitspreis),
  abschlag: optionalNumber(values.abschlag), umrechnungsfaktor: gas ? optionalNumber(values.umrechnungsfaktor) : 1,
});

export const laterEntries = (entries: ValueEntry[], date: string) => entries.filter(entry => entry.valid_from > date);
export const entryOn = (entries: ValueEntry[], kind: EntryKind, date: string) => entries.find(entry => entry.kind === kind && entry.valid_from === date);
/** The conditions that follow when these entries change `first` one after the other. */
export function withEntries(first: Conditions, entries: ValueEntry[]): Conditions[] {
  const result = [first];
  for (const { valid_from, values } of [...entries].sort((a, b) => a.valid_from.localeCompare(b.valid_from))) {
    const last = result[result.length - 1];
    if (last.effective_from === valid_from) result[result.length - 1] = { ...last, ...values };
    else result.push({ ...last, ...values, effective_from: valid_from });
  }
  return result;
}

/** One change to what applies from a day on. `entry` null removes it. */
export interface ChangePayload {
  year_id: string; kind: EntryKind; valid_from: string;
  /** What is stored for that day now. */ expected: ValueEntry['values'] | null;
  entry: ValueEntry['values'] | null;
}
export const changePayload = (period: Contract, entries: ValueEntry[], kind: EntryKind, date: string, entry: ValueEntry['values'] | null): ChangePayload =>
  ({ year_id: period.id, kind, valid_from: date, expected: entryOn(entries, kind, date)?.values ?? null, entry });
export const inPeriod = (period: Contract, date: string) => date >= period.period_start && (!period.period_end || date < period.period_end);

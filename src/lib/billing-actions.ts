import { exclusiveEnd, validPeriodEnd } from './billing-period';
import { conditionNumbers, laterEntries, valueErrors, type ConditionErrors, type ConditionValues } from './conditions';
import type { Contract, ValueEntry } from './types';

export interface ContinuationInput {
  start: string; /** Last day, or empty. */ end: string; provider: string; values: ConditionValues; confirmBoundary: boolean;
}
export function continuationErrors(period: Contract, periods: Contract[], entries: ValueEntry[], input: ContinuationInput, gas: boolean) {
  const errors: ConditionErrors & Partial<Record<'start' | 'end' | 'confirmBoundary', string>> =
    valueErrors(input.values, ['grundpreis', 'arbeitspreis', 'abschlag', ...(gas ? ['umrechnungsfaktor' as const] : [])]);
  if (periods.some(other => other.id !== period.id && other.period_start >= period.period_start)) errors.start = 'Bitte den neuesten Abrechnungszeitraum fortführen.';
  else if (!input.start || !validPeriodEnd(input.start, period.period_start) || input.start === period.period_start) errors.start = 'Der neue Beginn muss nach dem bisherigen Beginn liegen.';
  const later = laterEntries(entries, input.start);
  if (!validPeriodEnd(input.end, input.start)) errors.end = 'Bitte ein gültiges Ende ab dem neuen Beginn eingeben.';
  else if (input.end && later.some(entry => entry.valid_from > input.end)) errors.end = 'Spätere Preise oder Abschläge liegen nach diesem Ende. Bitte Ende oder Einträge prüfen.';
  if ((!period.period_end || input.start !== period.period_end || later.length > 0) && !input.confirmBoundary) errors.confirmBoundary = 'Bitte die Änderung der Grenzen, eine mögliche Lücke und die Übernahme späterer Preise und Abschläge bestätigen.';
  return errors;
}
export function continuationPayload(period: Contract, input: ContinuationInput, gas: boolean) {
  return { year_id: period.id, expected_end: period.period_end ?? null, starts_on: input.start, ends_before: exclusiveEnd(input.end),
    provider: input.provider.trim() || null, ...conditionNumbers(input.values, gas) };
}
export type ContinuationPayload = ReturnType<typeof continuationPayload>;

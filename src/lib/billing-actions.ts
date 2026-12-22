import { conditionNumbers, valueErrors, type ConditionErrors, type ConditionValues } from './conditions';
import type { Contract } from './types';

export interface ContinuationInput { start: string; /** Exclusive; null while open. */ end: string | null; provider: string; values: ConditionValues }
export function continuationErrors(period: Contract, periods: Contract[], values: ConditionValues, gas: boolean) {
  const errors: ConditionErrors & { start?: string } = valueErrors(values, ['grundpreis', 'arbeitspreis', 'abschlag', ...(gas ? ['umrechnungsfaktor' as const] : [])]);
  if (periods.some(other => other.id !== period.id && other.period_start >= period.period_start)) errors.start = 'Bitte den neuesten Abrechnungszeitraum fortführen.';
  return errors;
}
export const continuationPayload = (period: Contract, { start, end, provider, values }: ContinuationInput, gas: boolean) =>
  ({ year_id: period.id, expected_end: period.period_end ?? null, starts_on: start, ends_before: end, provider: provider.trim() || null, ...conditionNumbers(values, gas) });
export type ContinuationPayload = ReturnType<typeof continuationPayload>;

import { expect, it } from 'vitest';
import { nextErrors, nextOutcome, nextRequest, type NextInput } from './settle-year';
import { conditionValues } from './conditions';
import { understandingFixture } from './understanding-fixture';
import type { Contract } from './types';

const period: Contract = { id: 'p', meter_id: 'm', period_start: '2025-01-01', period_end: '2026-01-01' };
const input: NextInput = { start: '2026-01-01', provider: ' Neu ', values: { grundpreis: '', arbeitspreis: '40', abschlag: '0', umrechnungsfaktor: '' } };

it('previews the next year with the yearly usage of the last bill', () => {
  const { meter, data } = understandingFixture('electricity');
  const last = { ...data.contracts[0], period_end: '2026-11-01' };
  const values = conditionValues(data.ratesByContract[last.id][0]);
  const preview = (expected_usage?: number) => nextOutcome(meter, { ...last, expected_usage }, data.readings.slice(-1), [], { start: last.period_end, provider: '', values }, '2026-11-16').outcome;
  expect(preview(2500).projection?.basis).toBe('stated');
  expect(preview(undefined).projection).toBeNull();
});
it('only continues the newest year', () => {
  expect(nextErrors(period, [period], input, false, '2026-02-01')).toEqual({});
  expect(nextErrors(period, [period, { ...period, id: 'new', period_start: '2026-01-01' }], input, false, '2026-02-01').start).toBeTruthy();
});
it('sends blanks as unknown and zero as zero, and leaves the end open while a later change lies behind it', () => {
  expect(nextRequest(period, [], input, false).payload).toEqual({ year_id: 'p', expected_end: '2026-01-01', starts_on: '2026-01-01', ends_before: '2027-01-01',
    provider: 'Neu', grundpreis: null, arbeitspreis: 40, abschlag: 0, umrechnungsfaktor: 1 });
  expect(nextRequest(period, [{ kind: 'payment', valid_from: '2027-02-01', values: { abschlag: 90 } }], input, true).payload).toMatchObject({ ends_before: null, umrechnungsfaktor: null });
});

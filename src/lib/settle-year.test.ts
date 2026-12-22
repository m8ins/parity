import { expect, it } from 'vitest';
import { nextOutcome } from './settle-year';
import { conditionValues } from './conditions';
import { understandingFixture } from './understanding-fixture';

it('previews the next year with the yearly usage of the last bill', () => {
  const { meter, data } = understandingFixture('electricity');
  const period = { ...data.contracts[0], period_end: '2026-11-01', expected_usage: 2500 };
  const values = conditionValues(data.ratesByContract[period.id][0]);
  const preview = (usage?: number) => nextOutcome(meter, { ...period, expected_usage: usage }, data.readings.slice(-1), [], { start: period.period_end, provider: '', values }, '2026-11-16').outcome;
  expect(preview(2500).projection?.basis).toBe('stated');
  expect(preview(undefined).projection).toBeNull();
});

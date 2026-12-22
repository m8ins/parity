import { describe, expect, it } from 'vitest';
import { continuationErrors, continuationPayload, type ContinuationInput } from './billing-actions';
import type { Contract } from './types';

const period: Contract = { id: 'p', meter_id: 'm', period_start: '2025-01-01', period_end: '2026-01-01' };
const input: ContinuationInput = { start: '2026-01-01', end: null, provider: ' Neu ', values: { grundpreis: '20', arbeitspreis: '40', abschlag: '0', umrechnungsfaktor: '' } };

describe('starting the next year', () => {
  it('only continues the newest year', () => {
    expect(continuationErrors(period, [period], input.values, false)).toEqual({});
    expect(continuationErrors(period, [period, { ...period, id: 'new', period_start: '2026-01-01' }], input.values, false).start).toBeTruthy();
  });
  it('sends blanks as unknown and zero as zero', () => {
    expect(continuationPayload(period, { ...input, end: '2027-01-01', values: { ...input.values, grundpreis: '' } }, false)).toEqual({
      year_id: 'p', expected_end: '2026-01-01', starts_on: '2026-01-01', ends_before: '2027-01-01', provider: 'Neu', grundpreis: null, arbeitspreis: 40, abschlag: 0, umrechnungsfaktor: 1 });
    expect(continuationPayload(period, input, true)).toMatchObject({ ends_before: null, umrechnungsfaktor: null });
  });
});

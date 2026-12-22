import { describe, expect, it } from 'vitest';
import { continuationErrors, continuationPayload, type ContinuationInput } from './billing-actions';
import type { Contract, ValueEntry } from './types';

const period: Contract = { id: 'p', meter_id: 'm', period_start: '2025-01-01', period_end: '2026-01-01' };
const payment = (valid_from: string): ValueEntry => ({ kind: 'payment', valid_from, values: { abschlag: 100 } });
const input: ContinuationInput = { start: '2026-01-01', end: '', provider: ' Neu ', values: { grundpreis: '20', arbeitspreis: '40', abschlag: '0', umrechnungsfaktor: '' }, confirmBoundary: false };

describe('starting the next year', () => {
  it('requires confirmation for shortened/open boundaries, gaps and later entries', () => {
    expect(continuationErrors(period, [period], [], input, false)).toEqual({});
    expect(continuationErrors(period, [period], [], { ...input, start: '2025-12-01' }, false).confirmBoundary).toBeTruthy();
    expect(continuationErrors(period, [period], [], { ...input, start: '2026-02-01' }, false).confirmBoundary).toBeTruthy();
    expect(continuationErrors(period, [period], [payment('2026-06-01')], input, false).confirmBoundary).toBeTruthy();
  });
  it('blocks later entries outside the inclusive end', () => {
    expect(continuationErrors(period, [period], [payment('2026-06-01')], { ...input, end: '2026-05-31' }, false).end).toBeTruthy();
    expect(continuationErrors(period, [period], [payment('2026-06-01')], { ...input, end: '2026-06-01' }, false).end).toBeUndefined();
  });
  it('only continues the newest year, from a valid day after its start', () => {
    expect(continuationErrors(period, [period, { ...period, id: 'new', period_start: '2026-01-01' }], [], input, false).start).toBeTruthy();
    for (const start of ['', '2026-02-30', period.period_start]) expect(continuationErrors(period, [period], [], { ...input, start }, false).start).toBeTruthy();
  });
  it('sends blanks as unknown, zero as zero and an exclusive end', () => {
    expect(continuationPayload(period, { ...input, end: '2026-12-31', values: { ...input.values, grundpreis: '' } }, false)).toEqual({
      year_id: 'p', expected_end: '2026-01-01', starts_on: '2026-01-01', ends_before: '2027-01-01', provider: 'Neu', grundpreis: null, arbeitspreis: 40, abschlag: 0, umrechnungsfaktor: 1 });
    expect(continuationPayload(period, input, true)).toMatchObject({ ends_before: null, umrechnungsfaktor: null });
  });
});

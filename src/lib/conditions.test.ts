import { describe, expect, it } from 'vitest';
import { activeRate } from './calculations';
import { projectWithAllReadings } from './projection-fixture';
import { changePayload, conditionNumbers, conditionValues, inPeriod, valueErrors, withEntries } from './conditions';
import { entriesFor, understandingFixture } from './understanding-fixture';
import type { Conditions } from './types';

const { meter, data } = understandingFixture();
const contract = { ...data.contracts[0], period_start: '2025-01-01', period_end: '2025-02-01' };
const first: Conditions = { effective_from: '2025-01-01', grundpreis: 10, arbeitspreis: 30, abschlag: 100, umrechnungsfaktor: 1 };
const later: Conditions = { ...first, effective_from: '2025-01-25', arbeitspreis: 50, abschlag: 200 };
const all = ['grundpreis', 'arbeitspreis', 'abschlag', 'umrechnungsfaktor'] as const;

describe('entered values', () => {
  it('accepts German grouping and gas precision and keeps blanks unknown', () => {
    const values = { grundpreis: '1.234,56789', arbeitspreis: '12,34567', abschlag: '', umrechnungsfaktor: '10,71234567' };
    expect(valueErrors(values, all)).toEqual({});
    expect(conditionNumbers(values, true)).toEqual({ grundpreis: 1234.56789, arbeitspreis: 12.34567, abschlag: null, umrechnungsfaktor: 10.71234567 });
    expect(conditionNumbers({ ...values, abschlag: '0' }, false)).toMatchObject({ abschlag: 0, umrechnungsfaktor: 1 });
    expect(conditionValues({ ...first, grundpreis: null })).toMatchObject({ grundpreis: '', arbeitspreis: '30' });
  });
  it('refuses unreadable numbers, euros for cents and a factor of zero', () => {
    const errors = valueErrors({ grundpreis: '-1', arbeitspreis: '0,34', abschlag: '12.34', umrechnungsfaktor: '0' }, all);
    expect(Object.keys(errors).sort()).toEqual([...all].sort());
    expect(errors.arbeitspreis).toMatch('Cent');
  });
  it.each([['2024-12-31', false], ['2025-01-01', true], ['2025-01-31', true], ['2025-02-01', false]])('counts the start in and the end out: %s', (date, inside) => {
    expect(inPeriod(contract, date)).toBe(inside);
  });
});

describe('dated changes', () => {
  const entries = entriesFor([first, later], false);
  it('names what is stored for that very day, so a competing change is noticed', () => {
    expect(changePayload(contract, entries, 'payment', '2025-01-25', { abschlag: 120 })).toEqual({ year_id: contract.id, kind: 'payment', valid_from: '2025-01-25', expected: { abschlag: 200 }, entry: { abschlag: 120 } });
    expect(changePayload(contract, entries, 'price', '2025-01-10', null)).toMatchObject({ expected: null, entry: null });
  });
  it('lets a later entry change only its own values', () => {
    const changed = withEntries({ ...first, arbeitspreis: 31 }, [{ kind: 'payment', valid_from: '2025-01-25', values: { abschlag: 200 } }]);
    expect(changed).toEqual([{ ...first, arbeitspreis: 31 }, { ...first, arbeitspreis: 31, abschlag: 200, effective_from: '2025-01-25' }]);
    expect(withEntries(first, entriesFor([later], false))).toEqual([first, later]);
  });
  it('splits backdated and later prices with fixed independent 15/9/7 day expectations', () => {
    const middle = { ...first, effective_from: '2025-01-16', grundpreis: 20, arbeitspreis: 40, abschlag: 150 };
    const readings = [{ id: 'a', meter_id: meter.id, date: '2025-01-01', value: 0, created_at: '' }, { id: 'b', meter_id: meter.id, date: '2025-02-01', value: 310, created_at: '' }];
    const result = projectWithAllReadings(meter, contract, readings, [later, middle, first])!;
    // 10kWh per day: 15*.30 + 9*.40 + 7*.50, then daily base proration.
    const expected = 45 + 36 + 35 + (15 * 10 + 9 * 20 + 7 * 10) * 12 / 365;
    expect(activeRate([first, later], '2025-01-26')).toEqual(later);
    expect(result.projectedYearlyCost).toBeCloseTo(expected, 8);
    expect(result.currentYearlyPayment).toBeCloseTo((15 * 100 + 9 * 150 + 7 * 200) * 12 / 365, 8);
    expect(projectWithAllReadings(meter, contract, readings, [later])!.projectedYearlyCost).toBeNull();
  });
});

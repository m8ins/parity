import { readingFixture } from './reading-fixture';
import { conditionFields } from './conditions';
import type { Conditions, Contract, EntryKind, Meter, MeterData, Reading, ValueEntry } from './types';

/** The entries that would lead to these conditions. */
export const entriesFor = (rates: Conditions[], gas: boolean): ValueEntry[] => rates.flatMap((rate, index) =>
  (['price', 'payment', ...(gas ? ['factor' as const] : [])] as EntryKind[]).map(kind => {
    const keys = conditionFields.filter(field => field.kind === kind).map(field => field.key);
    return { kind, valid_from: rate.effective_from, values: Object.fromEntries(keys.map(key => [key, rate[key]])), changed: !index || keys.some(key => rate[key] !== rates[index - 1][key]) };
  })).filter(entry => entry.changed).map(({ kind, valid_from, values }) => ({ kind, valid_from, values }));

export const UNDERSTANDING_AS_OF = '2026-11-16';
// Pure synthetic data: importable in tests and the opt-in preview, no DB writes.
export function understandingFixture(scenario = 'electricity'): { meter: Meter; data: MeterData } {
  const gas = scenario.startsWith('gas');
  const meter: Meter = { ...readingFixture.initialMeters[gas ? 1 : 0],
    name: scenario === 'large' ? 'Strom · Werkstatt und Einliegerwohnung im hinteren Haus mit sehr langem Zählernamen' : gas ? 'Gas · Hauswirtschaft' : 'Strom · Keller' };
  const period: Contract = { id: 'period-current', meter_id: meter.id, supply_id: 'supply', period_start: '2026-01-01', period_end: '2027-01-01', provider: 'Stadtwerke Beispiel' };
  if (scenario === 'gas-open') { period.period_start = '2025-11-01'; period.period_end = undefined; }
  const previous: Contract = { ...period, id: 'period-previous', period_start: '2025-01-01', period_end: '2026-01-01', settlement_amount: gas ? 328 : -150, settlement_date: '2026-02-12' };
  const rate = (contract: Contract, props: Partial<Conditions> = {}): Conditions => ({ effective_from: contract.period_start,
    grundpreis: 10, arbeitspreis: gas ? 10 : 30, abschlag: gas ? 130 : 100, umrechnungsfaktor: gas ? 10 : 1, ...props });
  const reading = (date: string, value: number): Reading => ({ id: date, meter_id: meter.id, date, value, created_at: '' });
  let readings = [reading('2025-01-01', 0), reading('2026-01-01', gas ? 1000 : 3650), reading('2026-04-01', gas ? 1440 : 4550), reading('2026-11-01', gas ? 1735 : 6690)];
  let rates = [rate(period), rate(period, { effective_from: '2026-04-01', arbeitspreis: gas ? 12 : 35, abschlag: gas ? 140 : 110 })];
  if (scenario === 'late-start' || scenario === 'gas-late-start') {
    period.period_start = '2026-11-01'; period.period_end = '2027-11-01';
    readings = [reading('2026-10-31', 16824), reading('2026-11-05', 16853), reading('2026-11-10', 16885), reading('2026-11-15', 16918)];
    rates = [rate(period)];
  }
  // The year is over: bill to enter, bill entered, or no end recorded at all.
  if (scenario.includes('ended')) {
    period.period_start = '2025-11-01'; period.period_end = scenario.endsWith('-open') ? undefined : '2026-11-01';
    previous.period_start = '2024-11-01'; previous.period_end = '2025-11-01'; previous.settlement_date = '2025-12-04';
    readings = gas ? [reading('2025-11-01', 830), reading('2026-04-01', 1440), reading('2026-10-01', 1690)] : [reading('2025-11-01', 3040), reading('2026-04-01', 4550), reading('2026-10-01', 6380)];
    if (scenario.endsWith('-settled')) {
      period.settlement_amount = -17; period.settlement_date = '2026-11-14';
      readings.push(reading('2026-11-01', gas ? 1775 : 6690));
    }
    rates = [rate(period), rate(period, { effective_from: '2026-04-01', arbeitspreis: gas ? 12 : 35, abschlag: gas ? 140 : 110 })];
  }
  if (scenario === 'none') readings = [];
  if (scenario === 'one') readings = [reading('2026-01-01', 3650)];
  if (scenario === 'missing') rates = [];
  if (scenario === 'zero') rates = [rate(period, { grundpreis: 0, arbeitspreis: 0, abschlag: 0 })];
  if (scenario === 'large') readings = [reading('2026-01-01', 123456789.12345), reading('2026-11-01', 987654321.12345)];
  if (scenario === 'short') {
    period.period_start = '2026-01-15'; period.period_end = '2026-02-14';
    readings = [reading('2026-01-14', 999), reading('2026-01-15', 1000), reading('2026-02-14', 1300), reading('2026-03-01', 2000)];
    rates = [rate(period)];
  }
  if (scenario === 'gas-custom') meter.monthly_distribution = Array(12).fill(1 / 12);
  const earlier = [rate(previous), rate(previous, { effective_from: '2025-04-01', arbeitspreis: gas ? 12 : 35 })];
  return { meter, data: { contracts: [period, previous], readings, ratesByContract: { [period.id]: rates, [previous.id]: earlier },
    entriesByContract: { [period.id]: entriesFor(rates, gas), [previous.id]: entriesFor(earlier, gas) } } };
}

import { describe, it, expect, vi } from 'vitest';
import { projectWithAllReadings } from './projection-fixture';
import { Meter, Contract, Reading, Rate } from './types';

describe('calculateProjection', () => {
  const createMeter = (
    type: 'electricity' | 'gas',
    overrides?: Partial<Meter>,
  ): Meter => ({
    id: 'meter-1',
    user_id: 'user-1',
    name: 'Test Meter',
    type,
    created_at: '2024-01-01',
    updated_at: '2024-01-01',
    ...overrides,
  });

  const createContract = (
    meterId = 'meter-1',
    overrides?: Partial<Contract>,
  ): Contract => ({
    id: 'contract-1',
    meter_id: meterId,
    period_start: '2024-01-01',
    created_at: '2024-01-01',
    updated_at: '2024-01-01',
    ...overrides,
  });

  const createReadings = (
    values: { date: string; value: number }[],
  ): Reading[] =>
    values.map((v, i) => ({
      id: `r-${i}`,
      meter_id: 'meter-1',
      created_at: 'now',
      ...v,
    }));

  const createRate = (
    energyPrice: number,
    overrides?: Partial<Rate>,
  ): Rate => ({
    id: 'rate-1',
    contract_id: 'contract-1',
    effective_from: '2024-01-01',
    grundpreis: 10,
    arbeitspreis: energyPrice,
    abschlag: 100,
    umrechnungsfaktor: 1,
    created_at: '2024-01-01',
    ...overrides,
  });

  it('returns null for insufficient readings', () => {
    const meter = createMeter('electricity');
    const contract = createContract();
    const readings = createReadings([{ date: '2024-01-01', value: 1000 }]);
    const result = projectWithAllReadings(meter, contract, readings, []);
    expect(result).toBeNull();
  });

  it('calculates linear projection for electricity correctly', () => {
    const meter = createMeter('electricity');
    const contract = createContract();
    // 10 days, 100 kWh → 10 kWh/day
    // 2024 is a leap year (366 days). Projected = 100 / (10/366) = 3660.
    const readings = createReadings([
      { date: '2024-01-01', value: 1000 },
      { date: '2024-01-11', value: 1100 },
    ]);

    const rates = [createRate(30)];
    const result = projectWithAllReadings(meter, contract, readings, rates);

    expect(result).not.toBeNull();
    expect(result?.projectedYearlyConsumption).toBeCloseTo(3660, 0);
  });

  it('calculates seasonal projection for gas correctly', () => {
    // January to March carry 44 % of the gas profile but only a quarter of the days.
    // Use umrechnungsfaktor=1 to test pure seasonal distribution, not conversion.
    const contract = createContract();
    const readings = createReadings([
      { date: '2024-01-01', value: 1000 },
      { date: '2024-04-01', value: 1440 },
    ]);
    const gas = projectWithAllReadings(createMeter('gas'), contract, readings, [createRate(9.33)]);
    const linear = projectWithAllReadings(createMeter('electricity'), contract, readings, []);

    expect(gas?.projectedYearlyConsumption).toBeCloseTo(1000, 6);
    expect(linear?.projectedYearlyConsumption).toBeCloseTo((440 / 91) * 366, 6);
  });

  it('applies umrechnungsfaktor correctly', () => {
    const contract = createContract();
    const readings = createReadings([
      { date: '2024-01-01', value: 100 },
      { date: '2024-04-01', value: 144 },
    ]);
    const result = projectWithAllReadings(createMeter('gas'), contract, readings, [
      createRate(9.33, { umrechnungsfaktor: 10 }),
    ]);
    expect(result?.projectedYearlyConsumption).toBeCloseTo(1000, 6);
  });

  it('generates chart data correctly', () => {
    const date = new Date('2024-06-01T12:00:00Z');
    vi.setSystemTime(date);

    const meter = createMeter('electricity');
    const contract = createContract();
    const readings = createReadings([
      { date: '2024-01-01', value: 1000 },
      { date: '2024-02-01', value: 1310 }, // 31 days * 10 = 310
    ]);
    const result = projectWithAllReadings(meter, contract, readings, []);

    expect(result?.chartData).toBeDefined();
    expect(result?.chartData.length).toBeGreaterThanOrEqual(12);

    const firstPoint = result!.chartData[0];
    expect(new Date(firstPoint.date).toISOString()).toBe(
      new Date('2024-01-01T00:00:00.000Z').toISOString(),
    );
    expect(firstPoint.projected).toBe(0);
    expect(firstPoint.actual).toBe(0);

    const secondPoint = result!.chartData[1];
    expect(secondPoint.projected).toBeGreaterThan(300);
    expect(secondPoint.projected).toBeLessThan(320);
    expect(secondPoint.actual).toBeCloseTo(310, 0);

    vi.useRealTimers();
  });

  it('scopes the run-rate to the billing period for multi-year readings', () => {
    // A meter with readings spanning two contract years. The 2024 projection
    // must ignore the 2025 reading, so it equals the projection computed from
    // the 2024 readings alone.
    const meter = createMeter('electricity');
    const contract2024 = createContract('meter-1', {
      period_start: '2024-01-01',
      period_end: '2025-01-01',
    });
    const within2024 = [
      { date: '2024-01-01', value: 0 },
      { date: '2024-07-01', value: 1000 },
    ];
    const rates = [createRate(30)];

    const scoped = projectWithAllReadings(
      meter,
      contract2024,
      createReadings([...within2024, { date: '2025-07-01', value: 9000 }]),
      rates,
    );
    const isolated = projectWithAllReadings(
      meter,
      contract2024,
      createReadings(within2024),
      rates,
    );

    expect(scoped?.projectedYearlyConsumption).toBeCloseTo(
      isolated!.projectedYearlyConsumption!,
      5,
    );
  });

  it('difference sign follows the settlement convention', () => {
    const meter = createMeter('electricity');
    const contract = createContract();
    const readings = createReadings([
      { date: '2024-01-01', value: 1000 },
      { date: '2024-01-11', value: 1100 },
    ]);

    // High abschlag → overpaid → positive difference (Erstattung).
    const overpaid = projectWithAllReadings(meter, contract, readings, [
      createRate(30, { abschlag: 1000 }),
    ]);
    expect(overpaid?.difference).toBeGreaterThan(0);

    // Tiny abschlag → underpaid → negative difference (Nachzahlung).
    const underpaid = projectWithAllReadings(meter, contract, readings, [
      createRate(30, { abschlag: 1 }),
    ]);
    expect(underpaid?.difference).toBeLessThan(0);
  });

  it('calculates monthlyBreakdown correctly', () => {
    const meter = createMeter('electricity');
    const contract = createContract();
    const readings = createReadings([
      { date: '2024-01-01', value: 1000 },
      { date: '2024-02-01', value: 1100 },
      { date: '2024-03-01', value: 1200 },
    ]);
    const rate = createRate(30, { grundpreis: 10 });

    const result = projectWithAllReadings(meter, contract, readings, [rate]);

    expect(result?.monthlyBreakdown).toHaveLength(2);
    expect(result?.monthlyBreakdown[0].consumption).toBeCloseTo(100);
  });

  it('keeps monthlyBreakdown inside the selected period when later readings exist', () => {
    // Slice 3 intentionally replaces the old cross-period monthly table.
    // The July reading belongs to the next period and cannot extend this one.
    const meter = createMeter('electricity');
    const contract = createContract('meter-1', {
      period_start: '2025-07-01',
    });
    const readings = createReadings([
      { date: '2025-07-01', value: 10000 },
      { date: '2025-10-01', value: 10900 },
      { date: '2026-01-01', value: 11800 },
      { date: '2026-04-01', value: 12700 },
      { date: '2026-07-04', value: 13600 }, // past billingYearEnd (2026-07-01)
    ]);
    const rate = createRate(30, { grundpreis: 10, effective_from: '2025-07-01' });

    const result = projectWithAllReadings(meter, contract, readings, [rate]);

    expect(result).not.toBeNull();
    const julyEntry = result!.monthlyBreakdown.find((m) =>
      m.month.startsWith('2026-07'),
    );
    expect(julyEntry).toBeUndefined();
    expect(result!.monthlyBreakdown.every(m => m.end! <= '2026-07-01')).toBe(true);
  });
});

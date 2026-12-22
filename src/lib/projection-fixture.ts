import { calculateProjection } from './calculations';
import type { Contract, Meter, Rate, Reading } from './types';

/** Test helper: a projection once every reading is known. Open periods are viewed
 * on the last day of their first year. */
export function projectWithAllReadings(meter: Meter, contract: Contract, readings: Reading[], rates: Rate[]) {
  const [year, ...monthDay] = contract.period_start.split('-');
  const lastDay = new Date(Date.parse([Number(year) + 1, ...monthDay].join('-')) - 86400000).toISOString().slice(0, 10);
  return calculateProjection(meter, contract, readings, rates, contract.period_end ?? lastDay);
}

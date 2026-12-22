import { Meter, Contract, Rate, Reading, GAS_WEIGHTS } from './types';

export interface ProjectionResult {
  // Historical names retained for callers. All totals cover the billing PERIOD.
  // null consumption: too little of the heating season is known to estimate it.
  projectedYearlyConsumption: number | null;
  projectedYearlyCost: number | null;
  currentYearlyPayment: number | null;
  difference: number | null;
  recommendedMonthlyPayment: number | null;
  observedConsumption: number;
  // Readings behind the estimate, including those before the period.
  basisStart: string;
  basisEnd: string;
  chartData: ChartDataPoint[];
  monthlyBreakdown: MonthlyBreakdown[];
}
export interface ChartDataPoint {
  date: string;
  projected: number | null;
  actual: number | null;
}
export interface MonthlyBreakdown {
  month: string;
  end?: string;
  consumption: number;
  cost: number | null;
}
const DAY = 86_400_000;
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
function yearsLater(date: string, years: number): string {
  const result = new Date(`${date}T00:00:00Z`);
  result.setUTCFullYear(result.getUTCFullYear() + years);
  return iso(result.getTime());
}
/** The dates an estimate covers; end is exclusive. An open period is estimated in
 * assumed years from its start, using the one that contains `asOf`. */
export function estimateWindow(contract: Contract, asOf: string): { start: string; end: string } {
  if (contract.period_end) return { start: contract.period_start, end: contract.period_end };
  let years = 0;
  while (yearsLater(contract.period_start, years + 1) <= asOf) years++;
  return { start: yearsLater(contract.period_start, years), end: yearsLater(contract.period_start, years + 1) };
}
export function periodEnd(contract: Contract, asOf: string): string {
  return estimateWindow(contract, asOf).end;
}
const byDate = (a: Reading, b: Reading) => a.date.localeCompare(b.date);
/** Readings inside the estimated dates and known at `asOf`. */
export function readingsInPeriod(contract: Contract, readings: Reading[], asOf: string) {
  const { start, end } = estimateWindow(contract, asOf);
  return readings.filter(r => r.date >= start && r.date <= end && r.date <= asOf).sort(byDate);
}
export function activeRate(rates: Rate[], date: string): Rate | undefined {
  const applicable = rates.filter(r => r.effective_from <= date);
  const latest = applicable.reduce<string | undefined>((last, r) => !last || r.effective_from > last ? r.effective_from : last, undefined);
  const matches = applicable.filter(r => r.effective_from === latest);
  // Legacy duplicates have no defensible precedence. Surface missing/ambiguous
  // conditions rather than changing costs with an incidental database ordering.
  return matches.length === 1 ? matches[0] : undefined;
}
function daysInYear(date: Date) {
  const year = date.getUTCFullYear();
  return (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / DAY;
}

/** Readings up to `until`, back to the last gap in plausibility.
 * A falling or duplicate reading inside the period invalidates the estimate; an
 * older one (such as a replaced meter) only ends the usable history. */
function usableHistory(readings: Reading[], start: string, until: string): Reading[] | null {
  const sorted = readings.filter(r => r.date <= until).sort(byDate);
  const valid = (r: Reading) => Number.isFinite(r.value) && r.value >= 0;
  let first = sorted.length;
  while (first > 0) {
    const reading = sorted[first - 1], next = sorted[first];
    if (!valid(reading) || (next && (reading.date === next.date || reading.value > next.value))) {
      if (reading.date >= start) return null;
      break;
    }
    first--;
  }
  return sorted.slice(first);
}

// A meter counts as seasonal when its strongest month exceeds its weakest by this.
const SEASONAL_RATIO = 1.5;
// Share of the heating season that must be measured before extrapolating a year.
const MIN_HEATING_SHARE = 0.5;
// How much of a normal year the expectation weighs against measured deviation.
const INERTIA = { seasonal: 0.25, even: 0.05 };
// Even (electricity) usage follows recent behaviour; weight halves in this many days.
const RECENT_HALF_LIFE = 45;
// Longer reading intervals say how much a year used, but not in which month.
const MONTHLY_INTERVAL = 62;

/** The monthly shares of a normal year used for this meter; null spreads by day. */
export function usageProfile(meter: Meter): { shares: number[] | null; seasonal: boolean } {
  const distribution = meter.monthly_distribution;
  const custom = distribution?.length === 12 && distribution.every(w => Number.isFinite(w) && w >= 0) && distribution.some(w => w > 0);
  const months = custom ? distribution! : meter.type === 'gas' ? GAS_WEIGHTS : null;
  if (!months) return { shares: null, seasonal: false };
  const total = months.reduce((sum, w) => sum + w, 0);
  return { shares: months.map(w => w / total), seasonal: Math.max(...months) > Math.min(...months) * SEASONAL_RATIO };
}

/** Daily usage in meter units. Measured days keep their measured total. Other days
 * repeat the same date of the previous year, or, without one, share out the
 * measured annual level by monthly weight. Current usage then scales them. A month
 * counts by its share of the year, so a gas summer barely moves the winter. */
function usageModel(meter: Meter, history: Reading[]) {
  const { shares, seasonal } = usageProfile(meter);
  const weight = (time: number) => {
    const date = new Date(time), month = date.getUTCMonth();
    return shares ? shares[month] / new Date(Date.UTC(date.getUTCFullYear(), month + 1, 0)).getUTCDate() : 1 / daysInYear(date);
  };
  // Months above an equal share; only relevant for seasonal meters.
  const heating = seasonal ? shares!.map(share => share > 1 / 12 ? share : 0) : Array<number>(12).fill(0);

  const measured = new Map<number, { usage: number; interval: number }>();
  for (let i = 1; i < history.length; i++) {
    const from = Date.parse(history[i - 1].date), to = Date.parse(history[i].date);
    const used = history[i].value - history[i - 1].value, interval = (to - from) / DAY;
    let intervalWeight = 0;
    for (let day = from; day < to; day += DAY) intervalWeight += weight(day);
    for (let day = from; day < to; day += DAY) {
      measured.set(day, { usage: intervalWeight > 0 ? used * weight(day) / intervalWeight : used / interval, interval });
    }
  }
  const last = Date.parse(history[history.length - 1].date);
  const recentStart = Math.max(Date.parse(history[0].date), last - 365 * DAY);
  let recentUsage = 0, recentWeight = 0, heatingMeasured = 0;
  for (let day = recentStart; day < last; day += DAY) {
    recentUsage += measured.get(day)!.usage;
    recentWeight += weight(day);
    if (heating[new Date(day).getUTCMonth()] > 0) heatingMeasured += weight(day);
  }
  if (!(recentWeight > 0)) return null;
  const annual = recentUsage / recentWeight;
  const previous = (time: number) => {
    const date = new Date(time), year = date.getUTCFullYear(), month = date.getUTCMonth(), day = date.getUTCDate();
    for (let years = 1; years <= 5; years++) {
      const found = measured.get(Date.UTC(year - years, month, day));
      if (found) return found;
    }
    return undefined;
  };
  let actual = annual * (seasonal ? INERTIA.seasonal : INERTIA.even), expected = actual;
  for (let day = recentStart; day < last; day += DAY) {
    const before = previous(day);
    // Deviation from a generic season profile says nothing about this household.
    if (seasonal && (!before || before.interval > MONTHLY_INTERVAL)) continue;
    const relevance = seasonal ? 1 : 0.5 ** ((last - day) / DAY / RECENT_HALF_LIFE);
    actual += measured.get(day)!.usage * relevance;
    expected += (before?.usage ?? annual * weight(day)) * relevance;
  }
  const scale = expected > 0 ? actual / expected : 1;
  const levelKnown = heatingMeasured >= heating.reduce((sum, share) => sum + share, 0) * MIN_HEATING_SHARE;
  /** null: this day needs the annual level, but too little heating is measured. */
  return (time: number): number | null => {
    const known = measured.get(time);
    if (known) return known.usage;
    const before = previous(time);
    if (before) return before.usage * scale;
    return levelKnown ? annual * weight(time) * scale : null;
  };
}

/** Measured usage stays fixed and only the remaining days are estimated, see
 * usageModel. Observed values interpolate linearly between readings in the period.
 * Monthly prices/payments are prorated annually by day. UTC calendar days avoid DST.
 * End is exclusive for charges, inclusive ONLY for the closing meter reading.
 * No rates are backdated and missing money values remain null.
 * Only readings known at `asOf` count; it also selects the year of an open period. */
export function calculateProjection(meter: Meter, contract: Contract, readings: Reading[], rates: Rate[], asOf: string): ProjectionResult | null {
  const period = estimateWindow(contract, asOf);
  const start = Date.parse(period.start), end = Date.parse(period.end);
  if (!(end > start)) return null;
  const history = usableHistory(readings, period.start, period.end < asOf ? period.end : asOf);
  if (!history || history.length < 2) return null;
  const lastReading = history[history.length - 1];
  if (Date.parse(lastReading.date) < start - 365 * DAY) return null;
  const usage = usageModel(meter, history);
  if (!usage) return null;
  const samples = history.filter(r => r.date >= period.start);
  const observable = samples.length > 1;
  const firstTime = observable ? Date.parse(samples[0].date) : NaN;
  const lastTime = observable ? Date.parse(samples[samples.length - 1].date) : NaN;
  const estimateReading = (time: number): number | null => {
    if (!(time >= firstTime && time <= lastTime)) return null;
    const index = samples.findIndex(r => Date.parse(r.date) >= time);
    const after = samples[index];
    if (Date.parse(after.date) === time) return after.value;
    const before = samples[index - 1];
    return before.value + (after.value - before.value) *
      (time - Date.parse(before.date)) / (Date.parse(after.date) - Date.parse(before.date));
  };
  let projectable = true;
  for (let day = start; day < end; day += DAY) {
    if (usage(day) === null) { projectable = false; break; }
  }
  let consumption = 0, cost = 0, payments = 0, months = 0;
  let observed = 0;
  let costsKnown = true, paymentsKnown = true;
  const chartData: ChartDataPoint[] = [];
  const monthlyBreakdown: MonthlyBreakdown[] = [];
  // Observed consumption starts at the first reading in the period, never at an invented baseline.
  const emit = (day: number) => chartData.push({ date: new Date(day).toISOString(), projected: projectable ? consumption : null,
    actual: day >= firstTime && day <= lastTime ? observed : null });
  emit(start);
  let bucket: MonthlyBreakdown | undefined;
  for (let day = start; day < end; day += DAY) {
    const date = new Date(day), dateIso = iso(day);
    const rate = activeRate(rates, dateIso);
    const factor = meter.type === 'gas' ? rate?.umrechnungsfaktor : 1;
    // Gas without a known positive factor cannot yield a defensible kWh value.
    if (factor == null || !Number.isFinite(factor) || factor <= 0) return null;
    const daily = (usage(day) ?? 0) * factor;
    const monthlyPart = 12 / daysInYear(date);
    consumption += daily;
    months += monthlyPart;
    const priceKnown = rate && Number.isFinite(rate.grundpreis) && rate.grundpreis >= 0 &&
      Number.isFinite(rate.arbeitspreis) && rate.arbeitspreis >= 0;
    if (priceKnown) cost += rate.grundpreis * monthlyPart + daily * rate.arbeitspreis / 100;
    else costsKnown = false;
    if (rate && Number.isFinite(rate.abschlag) && rate.abschlag >= 0) payments += rate.abschlag * monthlyPart;
    else paymentsKnown = false;

    const before = estimateReading(day), after = estimateReading(day + DAY);
    if (before !== null && after !== null) {
      const used = (after - before) * factor;
      observed += used;
      if (!bucket || bucket.month.slice(0, 7) !== dateIso.slice(0, 7)) {
        bucket = { month: dateIso, end: iso(day + DAY), consumption: 0, cost: 0 };
        monthlyBreakdown.push(bucket);
      }
      bucket.end = iso(day + DAY);
      bucket.consumption += used;
      bucket.cost = priceKnown && bucket.cost !== null
        ? bucket.cost + rate.grundpreis * monthlyPart + used * rate.arbeitspreis / 100 : null;
    }
    const next = day + DAY;
    if (next === end || new Date(next).getUTCDate() === 1 || samples.some(r => r.date === iso(next))) emit(next);
  }
  const costKnown = costsKnown && projectable;
  const difference = costKnown && paymentsKnown ? payments - cost : null;
  return {
    projectedYearlyConsumption: projectable ? consumption : null,
    projectedYearlyCost: costKnown ? cost : null,
    currentYearlyPayment: paymentsKnown ? payments : null,
    difference,
    recommendedMonthlyPayment: costKnown ? cost / months : null,
    observedConsumption: observed,
    basisStart: history[0].date, basisEnd: lastReading.date,
    chartData, monthlyBreakdown,
  };
}

import { Meter, Contract, Conditions, Reading, GAS_WEIGHTS } from './types';

export interface ProjectionResult {
  // Historical names retained for callers. All totals cover the billing PERIOD.
  // null consumption: too little of the heating season is known to estimate it.
  projectedYearlyConsumption: number | null;
  projectedYearlyCost: number | null;
  currentYearlyPayment: number | null;
  difference: number | null;
  // Whole euros per month that would even out an expected shortfall when paid from
  // paymentChange.from to the period's end, also in place of payments stored for
  // later dates. null: payments suffice, or nothing can be advised.
  recommendedMonthlyPayment: number | null;
  // When a new payment can apply, what is paid until then and the months left to
  // pay it. null: too late in the period, or payments are unknown.
  paymentChange: { from: string; paidBefore: number; monthsLeft: number } | null;
  // What the days without readings are estimated from: the same dates of earlier
  // years, the measured annual level, or that level completed by the usage the last
  // bill states. null: every day is measured.
  basis: 'earlier-years' | 'annual-level' | 'stated' | null;
  // Readings behind the estimate, including those before the period.
  basisStart: string;
  basisEnd: string;
  chartData: ChartDataPoint[];
}
export interface ChartDataPoint {
  date: string;
  projected: number | null;
  // Cumulated costs, only meaningful while projectedYearlyCost is not null.
  cost: number;
}
export interface MonthlyUsage {
  /** First covered day. */ from: string;
  /** Day after the last covered one. */ to: string;
  /** Days without usage: only a part of the calendar month is covered, or, as `gap`,
   * days between `from` and `to` are missing because the meter was replaced. */
  coverage: 'month' | 'part' | 'gap';
  /** In kWh; null: the gas factor is unknown for some of the days. */ consumption: number | null;
  /** With the share of the base price; null: a price is unknown for some of the days. */ cost: number | null;
  /** No reading close to its start or end, so its share of a longer interval is a guess. */ estimated: boolean;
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
/** In date order; the same reading saved twice counts once. */
const distinctReadings = (readings: Reading[]) => [...readings].sort(byDate)
  .filter((r, i, sorted) => !sorted.slice(0, i).some(other => other.date === r.date && other.value === r.value));
/** Readings inside the estimated dates and known at `asOf`. */
export function readingsInPeriod(contract: Contract, readings: Reading[], asOf: string) {
  const { start, end } = estimateWindow(contract, asOf);
  return distinctReadings(readings.filter(r => r.date >= start && r.date <= end && r.date <= asOf));
}
export function activeRate<T extends { effective_from: string }>(rates: T[], date: string): T | undefined {
  const applicable = rates.filter(r => r.effective_from <= date);
  const latest = applicable.reduce<string | undefined>((last, r) => !last || r.effective_from > last ? r.effective_from : last, undefined);
  return applicable.find(r => r.effective_from === latest);
}
const knownAmount = (value: number | null | undefined): value is number => value != null && Number.isFinite(value) && value >= 0;
function daysInYear(date: Date) {
  const year = date.getUTCFullYear();
  return (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / DAY;
}
/** One day's usage in kWh and its costs, with the day's share of the base price.
 * Gas without a known positive factor cannot yield a defensible kWh value. */
function dayCost(meter: Meter, rate: Conditions | undefined, usage: number, time: number): { consumption: number | null; cost: number | null } {
  const factor = meter.type === 'gas' ? rate?.umrechnungsfaktor : 1;
  if (factor == null || !Number.isFinite(factor) || factor <= 0) return { consumption: null, cost: null };
  const consumption = usage * factor, base = rate?.grundpreis, price = rate?.arbeitspreis;
  return { consumption, cost: knownAmount(base) && knownAmount(price) ? base * 12 / daysInYear(new Date(time)) + consumption * price / 100 : null };
}

// A meter counts as seasonal when its strongest month exceeds its weakest by this.
const SEASONAL_RATIO = 1.5;
// Share of the heating season that must be measured before extrapolating a year.
const MIN_HEATING_SHARE = 0.5;
// Share of the heating season to compare before a coarse previous year is corrected.
const MIN_COMPARED_HEATING = 0.25;
// How much of a normal year the expectation weighs against measured deviation.
const INERTIA = { seasonal: 0.25, even: 0.05 };
// Even (electricity) usage follows recent behaviour; weight halves in this many days.
const RECENT_HALF_LIFE = 45;
// Longer reading intervals say how much a year used, but not in which month.
const MONTHLY_INTERVAL = 62;
// Days without a known annual level may carry this share of a period's normal usage.
const MAX_UNKNOWN_SHARE = 0.05;
// Usage this many times above every other interval is a replaced meter, not usage.
const METER_JUMP = 10;
// Other days needed before calling an interval a meter jump.
const MIN_COMPARISON_DAYS = 60;

/** The monthly shares of a normal year used for this meter; null spreads by day. */
export function usageProfile(meter: Meter): { shares: number[] | null; seasonal: boolean } {
  const distribution = meter.monthly_distribution;
  const custom = distribution?.length === 12 && distribution.every(w => Number.isFinite(w) && w >= 0) && distribution.some(w => w > 0);
  const months = custom ? distribution! : meter.type === 'gas' ? GAS_WEIGHTS : null;
  if (!months) return { shares: null, seasonal: false };
  const total = months.reduce((sum, w) => sum + w, 0);
  return { shares: months.map(w => w / total), seasonal: Math.max(...months) > Math.min(...months) * SEASONAL_RATIO };
}

/** Share of a normal year that falls on one day. */
function dayWeight(shares: number[] | null, time: number) {
  const date = new Date(time), month = date.getUTCMonth();
  return shares ? shares[month] / new Date(Date.UTC(date.getUTCFullYear(), month + 1, 0)).getUTCDate() : 1 / daysInYear(date);
}
/** Months above an equal share; only relevant for seasonal meters. */
function heatingShares({ shares, seasonal }: ReturnType<typeof usageProfile>) {
  return shares && seasonal ? shares.map(share => share > 1 / 12 ? share : 0) : Array<number>(12).fill(0);
}

/** Length and usage per normal year of every interval between readings. */
function intervalRates(meter: Meter, history: Reading[]) {
  const profile = usageProfile(meter), heating = heatingShares(profile);
  return history.slice(1).map((reading, i) => {
    const from = Date.parse(history[i].date), to = Date.parse(reading.date);
    let weight = 0, heated = 0;
    for (let day = from; day < to; day += DAY) {
      const part = dayWeight(profile.shares, day);
      weight += part;
      if (heating[new Date(day).getUTCMonth()] > 0) heated += part;
    }
    return { days: (to - from) / DAY, heated, rate: weight > 0 ? (reading.value - history[i].value) / weight : 0 };
  });
}

/** Index of the first reading after a meter was replaced by one with a higher
 * value, or 0. Only intervals that begin before the period are judged, and only
 * against enough other usage: a gas winter is no outlier next to a summer. */
function afterMeterJump(meter: Meter, history: Reading[], start: string): number {
  const heatingNeeded = heatingShares(usageProfile(meter)).reduce((sum, share) => sum + share, 0) * MIN_HEATING_SHARE;
  const intervals = intervalRates(meter, history);
  for (let i = intervals.length - 1; i >= 0; i--) {
    if (history[i].date >= start) continue;
    const others = intervals.filter((_, index) => index !== i);
    const usual = Math.max(0, ...others.map(other => other.rate));
    if (usual > 0 && intervals[i].rate > usual * METER_JUMP &&
      others.reduce((sum, other) => sum + other.days, 0) >= MIN_COMPARISON_DAYS &&
      others.reduce((sum, other) => sum + other.heated, 0) >= heatingNeeded) return i + 1;
  }
  return 0;
}

/** Readings up to `until`, back to the last gap in plausibility.
 * A falling or contradictory reading inside the period invalidates the estimate;
 * an older one, or a jump to a replaced meter, only ends the usable history. */
function usableHistory(meter: Meter, readings: Reading[], start: string, until: string): Reading[] | null {
  const sorted = distinctReadings(readings.filter(r => r.date <= until));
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
  const history = sorted.slice(first);
  return history.slice(afterMeterJump(meter, history, start));
}

/** Usage per day in meter units between readings: each interval keeps its measured
 * total, shared out by the monthly weights. A falling reading is no usage, and
 * neither is the interval that ends with the reading at index `jump`. */
function measuredDays(history: Reading[], weight: (time: number) => number, jump = 0) {
  const measured = new Map<number, { usage: number; interval: number }>();
  for (let i = 1; i < history.length; i++) {
    if (i === jump || history[i].value < history[i - 1].value) continue;
    const from = Date.parse(history[i - 1].date), to = Date.parse(history[i].date);
    const used = history[i].value - history[i - 1].value, interval = (to - from) / DAY;
    let intervalWeight = 0;
    for (let day = from; day < to; day += DAY) intervalWeight += weight(day);
    for (let day = from; day < to; day += DAY) {
      measured.set(day, { usage: intervalWeight > 0 ? used * weight(day) / intervalWeight : used / interval, interval });
    }
  }
  return measured;
}

/** Daily usage in meter units. Measured days keep their measured total. Other days
 * repeat the same date of the previous year, or, without one, share out the
 * measured annual level by monthly weight. Current usage then scales them. A month
 * counts by its share of the year, so a gas summer barely moves the winter.
 * `stated`: usage of a whole year according to the last bill, in meter units. It
 * stands in for the part of the last year that is not measured. */
function usageModel(meter: Meter, history: Reading[], stated: number | null) {
  const profile = usageProfile(meter), { shares, seasonal } = profile;
  const weight = (time: number) => dayWeight(shares, time);
  const heating = heatingShares(profile);

  const measured = measuredDays(history, weight);
  const last = Date.parse(history[history.length - 1].date);
  const recentStart = Math.max(Date.parse(history[0].date), last - 365 * DAY);
  let recentUsage = 0, recentWeight = 0, heatingMeasured = 0;
  for (let day = recentStart; day < last; day += DAY) {
    recentUsage += measured.get(day)!.usage;
    recentWeight += weight(day);
    if (heating[new Date(day).getUTCMonth()] > 0) heatingMeasured += weight(day);
  }
  const completed = stated !== null && recentWeight < 1;
  if (!(recentWeight > 0) && !completed) return null;
  const annual = completed ? recentUsage + stated * (1 - recentWeight) : recentUsage / recentWeight;
  const previous = (time: number) => {
    const date = new Date(time), year = date.getUTCFullYear(), month = date.getUTCMonth(), day = date.getUTCDate();
    for (let years = 1; years <= 5; years++) {
      const found = measured.get(Date.UTC(year - years, month, day));
      if (found) return found;
    }
    return undefined;
  };
  const inertia = annual * (seasonal ? INERTIA.seasonal : INERTIA.even);
  // Last year's days already contain the season, the annual level does not. Each
  // is scaled only by how current usage compares with that same reference.
  const yearly = { actual: inertia, expected: inertia }, level = { actual: inertia, expected: inertia };
  const coarse = { actual: 0, expected: 0, heating: 0 };
  for (let day = recentStart; day < last; day += DAY) {
    const { usage } = measured.get(day)!, before = previous(day);
    const relevance = seasonal ? 1 : 0.5 ** ((last - day) / DAY / RECENT_HALF_LIFE);
    // Deviation from a generic season profile says nothing about this household.
    if (!seasonal) {
      level.actual += usage * relevance;
      level.expected += annual * weight(day) * relevance;
    }
    if (!before) continue;
    if (!seasonal || before.interval <= MONTHLY_INTERVAL) {
      yearly.actual += usage * relevance;
      yearly.expected += before.usage * relevance;
    } else if (heating[new Date(day).getUTCMonth()] > 0) {
      // A long interval last year was spread by the generic profile: its summer is
      // a guess, but several heating months carry enough of the total to compare.
      coarse.actual += usage;
      coarse.expected += before.usage;
      coarse.heating += weight(day);
    }
  }
  const heatingTotal = heating.reduce((sum, share) => sum + share, 0);
  if (coarse.heating > 0 && coarse.heating >= heatingTotal * MIN_COMPARED_HEATING) {
    yearly.actual += coarse.actual;
    yearly.expected += coarse.expected;
  }
  const scale = (sums: { actual: number; expected: number }) => sums.expected > 0 ? sums.actual / sums.expected : 1;
  const yearlyScale = scale(yearly), levelScale = scale(level);
  const levelKnown = completed || heatingMeasured >= heatingTotal * MIN_HEATING_SHARE;
  /** `uncertain`: needs the annual level, but too little heating is measured. */
  return (time: number): { usage: number; weight: number; uncertain: boolean; source: 'measured' | 'earlier-years' | 'annual-level' | 'stated' } => {
    const known = measured.get(time), before = previous(time);
    if (known) return { usage: known.usage, weight: weight(time), uncertain: false, source: 'measured' };
    if (before) return { usage: before.usage * yearlyScale, weight: weight(time), uncertain: false, source: 'earlier-years' };
    return { usage: annual * weight(time) * levelScale, weight: weight(time), uncertain: !levelKnown, source: completed ? 'stated' : 'annual-level' };
  };
}

/** Whole euros, without rounding error adding one more. */
export const roundUpEuro = (amount: number) => Math.ceil(amount - 1e-9);
// With less than a month left, a new monthly payment no longer takes effect.
const MIN_DAYS_TO_ADJUST = 28;
/** First day a changed payment can apply: the current month counts as paid. */
function nextPaymentChange(start: string, asOf: string): string {
  if (asOf < start) return start;
  const [year, month] = asOf.split('-').map(Number);
  return iso(Date.UTC(year, month, 1));
}

/** Measured usage stays fixed and only the remaining days are estimated, see
 * usageModel.
 * Monthly prices/payments are prorated annually by day. UTC calendar days avoid DST.
 * End is exclusive for charges, inclusive ONLY for the closing meter reading.
 * No rates are backdated and missing money values remain null.
 * Only readings known at `asOf` count; it also selects the year of an open period. */
export function calculateProjection(meter: Meter, contract: Contract, readings: Reading[], rates: Conditions[], asOf: string): ProjectionResult | null {
  const period = estimateWindow(contract, asOf);
  const start = Date.parse(period.start), end = Date.parse(period.end);
  if (!(end > start)) return null;
  const history = usableHistory(meter, readings, period.start, period.end < asOf ? period.end : asOf);
  // The factor on the first day with one: the bill states kWh, the meter may count m³.
  const factor = meter.type === 'gas' ? rates.find(rate => rate.umrechnungsfaktor)?.umrechnungsfaktor : 1;
  const stated = contract.expected_usage && factor ? contract.expected_usage / factor : null;
  if (!history || history.length < (stated === null ? 2 : 1)) return null;
  const lastReading = history[history.length - 1];
  if (Date.parse(lastReading.date) < start - 365 * DAY) return null;
  const usage = usageModel(meter, history, stated);
  if (!usage) return null;
  const samples = history.filter(r => r.date >= period.start);
  // A few uncertain days, such as a closing reading taken early, do not matter.
  let totalWeight = 0, uncertainWeight = 0;
  const estimatedWeight = { 'earlier-years': 0, 'annual-level': 0, stated: 0 };
  for (let day = start; day < end; day += DAY) {
    const { weight, uncertain, source } = usage(day);
    totalWeight += weight;
    if (source !== 'measured') estimatedWeight[source] += weight;
    if (uncertain) uncertainWeight += weight;
  }
  const projectable = uncertainWeight <= totalWeight * MAX_UNKNOWN_SHARE;
  const adjustFrom = nextPaymentChange(period.start, asOf);
  let consumption = 0, cost = 0, payments = 0;
  let paidBefore = 0, monthsLeft = 0;
  let costsKnown = true, paymentsKnown = true;
  const chartData: ChartDataPoint[] = [];
  const emit = (day: number) => chartData.push({ date: new Date(day).toISOString(), projected: projectable ? consumption : null, cost });
  emit(start);
  for (let day = start; day < end; day += DAY) {
    const date = new Date(day), dateIso = iso(day);
    const rate = activeRate(rates, dateIso);
    const daily = dayCost(meter, rate, usage(day).usage, day);
    if (daily.consumption === null) return null;
    const monthlyPart = 12 / daysInYear(date);
    consumption += daily.consumption;
    if (dateIso >= adjustFrom) monthsLeft += monthlyPart;
    const payment = rate?.abschlag;
    if (daily.cost !== null) cost += daily.cost;
    else costsKnown = false;
    if (knownAmount(payment)) {
      const paid = payment * monthlyPart;
      payments += paid;
      if (dateIso < adjustFrom) paidBefore += paid;
    } else paymentsKnown = false;
    const next = day + DAY;
    if (next === end || new Date(next).getUTCDate() === 1 || samples.some(r => r.date === iso(next))) emit(next);
  }
  const costKnown = costsKnown && projectable;
  // Less than half a cent reads as 0,00 €, so it counts as even everywhere.
  const balance = Math.abs(payments - cost) < 0.005 ? 0 : payments - cost;
  const difference = costKnown && paymentsKnown ? balance : null;
  const paymentChange = paymentsKnown && end - Date.parse(adjustFrom) >= MIN_DAYS_TO_ADJUST * DAY
    ? { from: adjustFrom, paidBefore, monthsLeft } : null;
  return {
    projectedYearlyConsumption: projectable ? consumption : null,
    projectedYearlyCost: costKnown ? cost : null,
    currentYearlyPayment: paymentsKnown ? payments : null,
    difference,
    // Rounded up, so the only buffer is less than one euro per remaining month.
    recommendedMonthlyPayment: difference !== null && difference < 0 && paymentChange ? roundUpEuro((cost - paidBefore) / monthsLeft) : null,
    paymentChange,
    basis: !estimatedWeight['earlier-years'] && !estimatedWeight['annual-level'] && !estimatedWeight.stated ? null
      : estimatedWeight['earlier-years'] >= estimatedWeight['annual-level'] + estimatedWeight.stated ? 'earlier-years'
        : estimatedWeight.stated ? 'stated' : 'annual-level',
    basisStart: history[0].date, basisEnd: lastReading.date,
    chartData,
  };
}

// A reading this many days beside a month's start or end still separates the months:
// only the few days between them are a guess, not the whole interval.
const MONTH_BOUNDARY_DAYS = 3;
/** Drops a mistyped reading beside a falling one: usage up to it or away from it is
 * far above every undisturbed interval. A replaced meter goes on at the usual rate,
 * so its readings stay, and without enough other usage only a correction on the
 * same day is recognised. */
function withoutOutliers(meter: Meter, history: Reading[]): Reading[] {
  const intervals = intervalRates(meter, history);
  const falls = (i: number) => i >= 0 && i < intervals.length && history[i + 1].value < history[i].value;
  const undisturbed = intervals.filter((_, i) => !falls(i - 1) && !falls(i) && !falls(i + 1));
  const usual = Math.max(0, ...undisturbed.map(interval => interval.rate));
  const comparable = usual > 0 && undisturbed.reduce((sum, interval) => sum + interval.days, 0) >= MIN_COMPARISON_DAYS;
  const implausible = (i: number) => intervals[i]?.days === 0 ? history[i + 1].value > history[i].value
    : comparable && intervals[i]?.rate > usual * METER_JUMP;
  return history.filter((_, i) => !(falls(i) && implausible(i - 1)) && !(falls(i - 1) && implausible(i)));
}
/** Usage and costs of every calendar month between readings, newest first and across
 * billing periods. Prices are those of the period a day belongs to. A falling
 * reading or a jump to a replaced meter is no usage, so those days are left out. */
export function monthlyUsage(meter: Meter, contracts: Contract[], ratesByContract: Record<string, Conditions[]>, readings: Reading[], asOf: string): MonthlyUsage[] {
  // Old and new meter may be read on the same day; the later entry is the new one.
  const history = withoutOutliers(meter, distinctReadings(readings.filter(r => r.date <= asOf && Number.isFinite(r.value) && r.value >= 0)
    .sort((a, b) => a.created_at.localeCompare(b.created_at))));
  const { shares } = usageProfile(meter);
  const current = contracts.reduce((latest, { period_start }) => period_start > latest ? period_start : latest, '');
  const days = measuredDays(history, time => dayWeight(shares, time), afterMeterJump(meter, history, current));
  const near = (r: Reading, date: string) => Math.abs(Date.parse(r.date) - Date.parse(date)) <= MONTH_BOUNDARY_DAYS * DAY;
  // Two different readings: a few days beside a single one are still a slice of a longer interval.
  const separated = (from: string, to: string) => history.some((first, i) => near(first, from) && history.slice(i + 1).some(r => r.date > first.date && near(r, to)));
  const months = new Map<string, Omit<MonthlyUsage, 'coverage' | 'estimated'> & { days: number }>();
  for (const [time, { usage }] of days) {
    const date = iso(time), key = date.slice(0, 7);
    const contract = contracts.find(c => c.period_start <= date && (!c.period_end || date < c.period_end));
    const rate = contract && activeRate(ratesByContract[contract.id] ?? [], date);
    const { consumption, cost } = dayCost(meter, rate, usage, time);
    const month = months.get(key) ?? { from: date, to: date, consumption: 0, cost: 0, days: 0 };
    month.to = iso(time + DAY);
    month.days++;
    month.consumption = consumption === null || month.consumption === null ? null : month.consumption + consumption;
    month.cost = cost === null || month.cost === null ? null : month.cost + cost;
    months.set(key, month);
  }
  return [...months].reverse().map(([key, { days: covered, ...month }]) => {
    const [year, number] = key.split('-').map(Number);
    return { ...month, estimated: !separated(month.from, month.to),
      coverage: covered < (Date.parse(month.to) - Date.parse(month.from)) / DAY ? 'gap'
        : covered === new Date(Date.UTC(year, number, 0)).getUTCDate() ? 'month' : 'part' };
  });
}

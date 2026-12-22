import type { SupabaseClient } from "@supabase/supabase-js";
import { inclusiveEnd } from "./billing-period";
import { monthYear } from "./outcome";
import { yearConditions, yearEntries, type BillingYear, type ContractPrice, type SupplyContract, type YearGasFactor, type YearPayment } from "./split-model";
import type { Contract, Meter, Reading, MeterData } from "./types";

type StoredContract = SupplyContract & { contract_prices: ContractPrice[] };
type StoredYear = BillingYear & { year_payments: YearPayment[]; year_gas_factors: YearGasFactor[] };

/** Joins the stored contracts and years to what the app shows, newest year first. */
export function meterData(gas: boolean, supplies: StoredContract[], years: StoredYear[], readings: Reading[]): MeterData {
  const sorted = [...years].sort((a, b) => b.starts_on.localeCompare(a.starts_on));
  const prices = supplies.flatMap(supply => supply.contract_prices);
  const each = <T,>(join: (year: StoredYear, newest: boolean) => T) => Object.fromEntries(sorted.map((year, index) => [year.id, join(year, index === 0)]));
  return {
    contracts: sorted.map(year => ({
      id: year.id, meter_id: year.meter_id, period_start: year.starts_on, period_end: year.ends_before ?? undefined,
      provider: supplies.find(supply => supply.starts_on <= year.starts_on && (!supply.ends_before || year.starts_on < supply.ends_before))?.provider ?? undefined,
      settlement_amount: year.settlement_amount ?? undefined, settlement_date: year.settlement_date ?? undefined, expected_usage: year.expected_usage ?? undefined,
    })),
    ratesByContract: each((year, newest) => yearConditions(year, supplies, prices, year.year_payments, year.year_gas_factors, gas, newest)),
    entriesByContract: each((year, newest) => yearEntries(year, supplies, prices, year.year_payments, year.year_gas_factors, newest)),
    readings,
  };
}

/** Loads everything about a meter. Works with both the browser and server clients. */
export async function loadMeterData(supabase: SupabaseClient, meter: Pick<Meter, 'id' | 'type'>): Promise<MeterData> {
  const [supplies, years, readings] = await Promise.all([
    supabase.from('supply_contracts').select('*, contract_prices(*)').eq('meter_id', meter.id),
    supabase.from('billing_years').select('*, year_payments(*), year_gas_factors(*)').eq('meter_id', meter.id),
    supabase.from('readings').select('*').eq('meter_id', meter.id).order('date', { ascending: true }),
  ]);
  const error = supplies.error ?? years.error ?? readings.error;
  if (error) throw error;
  return meterData(meter.type === 'gas', supplies.data as StoredContract[], years.data as StoredYear[], readings.data as Reading[]);
}

/** A billing period as its provider and months, e.g. "e.on, Oktober 2025 bis September 2026". */
export function formatPeriodLabel(contract: Contract): string {
  const start = monthYear(contract.period_start);
  const end = contract.period_end && monthYear(inclusiveEnd(contract));
  const range = !end ? `seit ${start}` : end === start ? start : `${start} bis ${end}`;
  return contract.provider ? `${contract.provider}, ${range}` : range;
}

/**
 * Adds one year to an ISO date string (YYYY-MM-DD), preserving month/day.
 * Pure string math to avoid timezone drift.
 */
export function addOneYear(isoDate: string): string {
  const [y, m, d] = isoDate.split("-");
  return `${Number(y) + 1}-${m}-${d}`;
}

/** All meters with their data, oldest first. */
export async function loadMeters(supabase: SupabaseClient): Promise<{ meters: Meter[]; data: Record<string, MeterData> }> {
  const { data, error } = await supabase.from('meters').select('*').order('created_at', { ascending: true });
  if (error || !data) throw error ?? new Error('Keine Übersicht erhalten');
  const meters = data as Meter[];
  const loaded = await Promise.all(meters.map(meter => loadMeterData(supabase, meter)));
  return { meters, data: Object.fromEntries(meters.map((meter, index) => [meter.id, loaded[index]])) };
}

import type { SupabaseClient } from "@supabase/supabase-js";
import { inclusiveEnd } from "./billing-period";
import { monthYear } from "./outcome";
import { Contract, Meter, Rate, Reading, MeterData } from "./types";

/**
 * Loads every billing period of a meter together with its rates and readings.
 * Works with both the browser and server Supabase clients.
 */
export async function loadMeterData(
  supabase: SupabaseClient,
  meterId: string,
): Promise<MeterData> {
  const { data: contractsData, error: contractsError } = await supabase
    .from("contracts")
    .select("*")
    .eq("meter_id", meterId)
    .order("period_start", { ascending: false });
  if (contractsError) throw contractsError;

  const contracts = (contractsData as Contract[]) || [];

  const [ratesRes, readingsRes] = await Promise.all([
    contracts.length
      ? supabase
          .from("rates")
          .select("*")
          .in(
            "contract_id",
            contracts.map((c) => c.id),
          )
          .order("effective_from", { ascending: true })
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from("readings")
      .select("*")
      .eq("meter_id", meterId)
      .order("date", { ascending: true }),
  ]);
  if (ratesRes.error) throw ratesRes.error;
  if (readingsRes.error) throw readingsRes.error;

  const ratesByContract: Record<string, Rate[]> = {};
  for (const rate of (ratesRes.data as Rate[]) || []) {
    (ratesByContract[rate.contract_id] ??= []).push(rate);
  }

  return {
    contracts,
    ratesByContract,
    readings: (readingsRes.data as Reading[]) || [],
  };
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
  const loaded = await Promise.all(meters.map(meter => loadMeterData(supabase, meter.id)));
  return { meters, data: Object.fromEntries(meters.map((meter, index) => [meter.id, loaded[index]])) };
}

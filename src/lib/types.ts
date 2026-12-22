export type MeterType = 'electricity' | 'gas';

export interface Meter {
  id: string;
  user_id: string;
  name: string;
  type: MeterType;
  monthly_distribution?: number[];
  created_at: string;
  updated_at: string;
}

// A billing year as the app shows it, with the provider of the contract it begins with.
export interface Contract {
  id: string;
  meter_id: string;
  /** The contract it begins with. It may run on through later years. */ supply_id?: string;
  period_start: string; // ISO Date YYYY-MM-DD
  period_end?: string;
  provider?: string; // energy supplier for this period (e.g. "e.on", "Vattenfall")
  settlement_amount?: number; // signed €: >= 0 = Erstattung, < 0 = Nachzahlung
  settlement_date?: string; // ISO Date YYYY-MM-DD
  expected_usage?: number; // kWh per year according to the last bill
}

/** What applies from one day on. null = unknown. */
export interface Conditions {
  effective_from: string;
  grundpreis: number | null;   // €/month
  arbeitspreis: number | null; // ct/kWh
  abschlag: number | null;     // €/month
  umrechnungsfaktor: number | null; // kWh/m³ (1 for electricity)
}

/** Prices, payment and gas factor change independently, each from its own day on. */
export type EntryKind = 'price' | 'payment' | 'factor';
export interface ValueEntry {
  kind: EntryKind;
  valid_from: string;
  values: Partial<Omit<Conditions, 'effective_from'>>;
  /** Day of the price from an earlier year that applies again without this entry. */ fallback?: string;
}

export interface Reading {
  id: string;
  meter_id: string;
  date: string; // ISO Date YYYY-MM-DD
  value: number;
  created_at: string;
}

// All billing periods of a single meter, plus the conditions per period and the
// meter's (cumulative) readings. Used by the dashboard and detail views to
// switch between contract years.
export interface MeterData {
  contracts: Contract[]; // newest period first
  ratesByContract: Record<string, Conditions[]>; // everything that applies, per period id, oldest first
  entriesByContract: Record<string, ValueEntry[]>; // the stored entries behind it, oldest first
  readings: Reading[]; // ascending by date
}

// Standard Load Profile (H0) approximation for German households.
// Jan = index 0, Dec = index 11. Sums to 1.0.
export const GAS_WEIGHTS = [
  0.170, // Jan
  0.150, // Feb
  0.120, // Mar
  0.080, // Apr
  0.040, // May
  0.020, // Jun
  0.015, // Jul
  0.015, // Aug
  0.035, // Sep
  0.090, // Oct
  0.120, // Nov
  0.145  // Dec
];

export const ELECTRICITY_WEIGHTS = Array(12).fill(1 / 12);

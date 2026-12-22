import type { Rate } from './types';

/** Provider and prices. Runs across billing years. */
export interface SupplyContract {
  id: string;
  meter_id: string;
  provider: string | null;
  starts_on: string;
  ends_before: string | null; // exclusive; null = still running
}
export interface ContractPrice {
  contract_id: string;
  valid_from: string;
  grundpreis: number | null;   // €/month, null = unknown
  arbeitspreis: number | null; // ct/kWh, null = unknown
}
/** The year the provider settles, with the payments the household chooses. */
export interface BillingYear {
  id: string;
  meter_id: string;
  starts_on: string;
  ends_before: string | null; // exclusive; null = not confirmed
  settlement_amount: number | null;
  settlement_date: string | null;
}
export interface YearPayment { year_id: string; valid_from: string; abschlag: number }
export interface YearGasFactor { year_id: string; valid_from: string; umrechnungsfaktor: number }

/** What applies on one day of a billing year. null = unknown. */
export type YearConditions = Omit<Rate, 'grundpreis' | 'arbeitspreis' | 'abschlag' | 'umrechnungsfaktor'> &
  { [Key in 'grundpreis' | 'arbeitspreis' | 'abschlag' | 'umrechnungsfaktor']: number | null };

function latest<T extends { valid_from: string }>(rows: T[], date: string): T | undefined {
  return rows.reduce<T | undefined>((last, row) => row.valid_from <= date && (!last || row.valid_from > last.valid_from) ? row : last, undefined);
}

/** Joins a year's payments and gas factors with the prices of the contracts that
 * run during it, one entry per date on which anything changes. */
export function yearConditions(year: BillingYear, contracts: SupplyContract[], prices: ContractPrice[],
  payments: YearPayment[], factors: YearGasFactor[], gas: boolean): YearConditions[] {
  const running = contracts.filter(contract => contract.meter_id === year.meter_id &&
    (!year.ends_before || contract.starts_on < year.ends_before) && (!contract.ends_before || contract.ends_before > year.starts_on));
  const yearPayments = payments.filter(row => row.year_id === year.id);
  const yearFactors = factors.filter(row => row.year_id === year.id);
  const contractPrices = prices.filter(row => running.some(contract => contract.id === row.contract_id));
  const dates = new Set([year.starts_on, ...[...contractPrices, ...yearPayments, ...yearFactors].map(row => row.valid_from)
    .filter(date => date > year.starts_on && (!year.ends_before || date < year.ends_before))]);
  return [...dates].sort().map(date => {
    const price = latest(contractPrices, date);
    return {
      id: `${year.id}:${date}`, contract_id: year.id, effective_from: date, created_at: '',
      grundpreis: price?.grundpreis ?? null, arbeitspreis: price?.arbeitspreis ?? null,
      abschlag: latest(yearPayments, date)?.abschlag ?? null,
      umrechnungsfaktor: gas ? latest(yearFactors, date)?.umrechnungsfaktor ?? null : 1,
    };
  });
}

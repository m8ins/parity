import type { Conditions } from './types';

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

function latest<T extends { valid_from: string }>(rows: T[], date: string): T | undefined {
  return rows.reduce<T | undefined>((last, row) => row.valid_from <= date && (!last || row.valid_from > last.valid_from) ? row : last, undefined);
}

/** Joins a year's payments and gas factors with the prices of the contract running
 * on each day, one entry per date on which anything may change. */
export function yearConditions(year: BillingYear, contracts: SupplyContract[], prices: ContractPrice[],
  payments: YearPayment[], factors: YearGasFactor[], gas: boolean): Conditions[] {
  const meterContracts = contracts.filter(contract => contract.meter_id === year.meter_id);
  const contractPrices = prices.filter(row => meterContracts.some(contract => contract.id === row.contract_id));
  const yearPayments = payments.filter(row => row.year_id === year.id);
  const yearFactors = factors.filter(row => row.year_id === year.id);
  const changes = [
    ...meterContracts.flatMap(contract => [contract.starts_on, contract.ends_before]),
    ...[...contractPrices, ...yearPayments, ...yearFactors].map(row => row.valid_from),
  ].filter(date => date !== null && date > year.starts_on && (!year.ends_before || date < year.ends_before)) as string[];
  return [...new Set([year.starts_on, ...changes])].sort().map(date => {
    const running = meterContracts.find(contract => contract.starts_on <= date && (!contract.ends_before || date < contract.ends_before));
    const price = latest(contractPrices.filter(row => row.contract_id === running?.id), date);
    return {
      effective_from: date,
      grundpreis: price?.grundpreis ?? null, arbeitspreis: price?.arbeitspreis ?? null,
      abschlag: latest(yearPayments, date)?.abschlag ?? null,
      umrechnungsfaktor: gas ? latest(yearFactors, date)?.umrechnungsfaktor ?? null : 1,
    };
  });
}

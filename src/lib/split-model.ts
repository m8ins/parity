import type { Conditions, ValueEntry } from './types';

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
  expected_usage: number | null; // kWh/year according to the last bill
}
export interface YearPayment { year_id: string; valid_from: string; abschlag: number }
export interface YearGasFactor { year_id: string; valid_from: string; umrechnungsfaktor: number }

function latest<T extends { valid_from: string }>(rows: T[], date: string): T | undefined {
  return rows.reduce<T | undefined>((last, row) => row.valid_from <= date && (!last || row.valid_from > last.valid_from) ? row : last, undefined);
}

/** The contract running on a day. */
export const contractOn = <T extends SupplyContract>(contracts: T[], date: string) =>
  contracts.find(contract => contract.starts_on <= date && (!contract.ends_before || date < contract.ends_before));
const inYear = (year: BillingYear, date: string, newest: boolean) => newest || !year.ends_before || date < year.ends_before;

/** Joins a year's payments and gas factors with the prices of the contract running
 * on each day, one entry per date on which anything may change. What is stored for
 * days after a year's end only matters for the newest one: the next year takes it over. */
export function yearConditions(year: BillingYear, contracts: SupplyContract[], prices: ContractPrice[],
  payments: YearPayment[], factors: YearGasFactor[], gas: boolean, newest = false): Conditions[] {
  const meterContracts = contracts.filter(contract => contract.meter_id === year.meter_id);
  const contractPrices = prices.filter(row => meterContracts.some(contract => contract.id === row.contract_id));
  const yearPayments = payments.filter(row => row.year_id === year.id);
  const yearFactors = factors.filter(row => row.year_id === year.id);
  const changes = [
    ...meterContracts.flatMap(contract => [contract.starts_on, contract.ends_before]),
    ...[...contractPrices, ...yearPayments, ...yearFactors].map(row => row.valid_from),
  ].filter(date => date !== null && date > year.starts_on && inYear(year, date, newest)) as string[];
  return [...new Set([year.starts_on, ...changes])].sort().map(date => {
    const running = contractOn(meterContracts, date);
    const price = latest(contractPrices.filter(row => row.contract_id === running?.id), date);
    return {
      effective_from: date,
      grundpreis: price?.grundpreis ?? null, arbeitspreis: price?.arbeitspreis ?? null,
      abschlag: latest(yearPayments, date)?.abschlag ?? null,
      umrechnungsfaktor: gas ? latest(yearFactors, date)?.umrechnungsfaktor ?? null : 1,
    };
  });
}

/** The stored entries behind `yearConditions`, oldest first. Prices may have been
 * entered in an earlier year; the one still valid on the first day is included. */
export function yearEntries(year: BillingYear, contracts: SupplyContract[], prices: ContractPrice[],
  payments: YearPayment[], factors: YearGasFactor[], newest = false): ValueEntry[] {
  const priceRows = contracts.filter(contract => contract.meter_id === year.meter_id && (!contract.ends_before || contract.ends_before > year.starts_on)).flatMap(contract => {
    const rows = prices.filter(row => row.contract_id === contract.id && (!contract.ends_before || row.valid_from < contract.ends_before) && inYear(year, row.valid_from, newest));
    const first = latest(rows, year.starts_on);
    const inherited = first && latest(rows.filter(row => row !== first), first.valid_from);
    return rows.filter(row => row === first || row.valid_from > year.starts_on)
      .map(row => row === first && inherited ? { ...row, fallback: inherited.valid_from } : row);
  });
  return [
    ...priceRows.map(({ valid_from, grundpreis, arbeitspreis, ...row }): ValueEntry => ({ kind: 'price', valid_from, values: { grundpreis, arbeitspreis }, ...('fallback' in row && { fallback: row.fallback }) })),
    ...payments.filter(row => row.year_id === year.id && inYear(year, row.valid_from, newest)).map(({ valid_from, abschlag }): ValueEntry => ({ kind: 'payment', valid_from, values: { abschlag } })),
    ...factors.filter(row => row.year_id === year.id && inYear(year, row.valid_from, newest)).map(({ valid_from, umrechnungsfaktor }): ValueEntry => ({ kind: 'factor', valid_from, values: { umrechnungsfaktor } })),
  ].sort((a, b) => a.valid_from.localeCompare(b.valid_from));
}

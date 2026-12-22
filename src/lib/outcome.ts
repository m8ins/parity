import { calculateProjection, estimateWindow, readingsInPeriod } from './calculations';
import { periodIsFinished, shiftDate } from './billing-period';
import { paymentPlan, type PaymentPlan } from './payment-plan';
import type { ProjectionResult } from './calculations';
import type { Contract, Meter, Rate, Reading } from './types';

export const euro = (value: number) => `${Math.round(value).toLocaleString('de-DE')} €`;
export const kwh = (value: number) => `${Math.round(value).toLocaleString('de-DE')} kWh`;
/** Contract amounts keep their cents, whole euros stay short. */
export const price = (value: number) => `${value.toLocaleString('de-DE', { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 })} €`;
export const longDay = (date: string) => new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(date));
export const monthYear = (date: string) => new Intl.DateTimeFormat('de-DE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(date));

/** Amount and word belong together: colour or sign never carry the meaning alone. */
export function balanceWords(balance: number) {
  const rounded = Math.round(balance);
  return { amount: euro(Math.abs(rounded)), word: rounded === 0 ? 'ausgeglichen' : rounded < 0 ? 'Nachzahlung' : 'Erstattung' };
}

/** The same in one phrase, e.g. "52 € Nachzahlung" or "ausgeglichen". */
export function balanceText(balance: number) {
  const { amount, word } = balanceWords(balance);
  return word === 'ausgeglichen' ? word : `${amount} ${word}`;
}

export type PeriodState = 'none' | 'settled' | 'finished' | 'forecast' | 'open';
export interface PeriodOutcome {
  state: PeriodState;
  balance: number | null;
  /** What is missing while there is no balance. `next` names the step that helps. */
  hint: { title: string; next?: string } | null;
  lastDay: string;
  start: string;
  /** The end is not recorded; the year is assumed from the start date. */
  assumed: boolean;
  projection: ProjectionResult | null;
  plan: PaymentPlan | null;
}

function missing(projection: ProjectionResult | null, rates: Rate[], readings: Reading[], inPeriod: number): PeriodOutcome['hint'] {
  if (rates.some((rate, index) => rates.some((other, i) => i !== index && other.effective_from === rate.effective_from))) return { title: 'Preise sind doppelt erfasst', next: 'Für dasselbe Datum gibt es mehrere Einträge. Prüfe sie unter Vertrag.' };
  if (!projection) {
    if (inPeriod < 2) return { title: inPeriod === 1 ? 'Noch eine Ablesung fehlt' : readings.length ? 'Noch keine Ablesung im Abrechnungsjahr' : 'Noch keine Ablesung', next: 'Nach zwei Ablesungen siehst du hier, ob dein Abschlag reicht.' };
    return { title: 'Noch keine Prognose möglich', next: 'Prüfe, ob die Ablesungen aufsteigen und bei Gas ein Umrechnungsfaktor hinterlegt ist.' };
  }
  if (projection.projectedYearlyConsumption === null) return { title: 'Noch zu früh für eine Prognose', next: 'Dafür fehlt Verbrauch aus der Heizzeit. Trag Stände aus dem letzten Winter nach, zum Beispiel Anfang und Ende deiner letzten Rechnung.' };
  if (projection.projectedYearlyCost === null) return { title: 'Preise fehlen', next: 'Trag Grundpreis und Arbeitspreis unter Vertrag ein.' };
  if (projection.difference === null) return { title: 'Abschlag fehlt', next: 'Trag deinen Abschlag unter Vertrag ein.' };
  return null;
}

/** One answer per billing period, shared by the overview card and the meter page. */
export function periodOutcome(meter: Meter, contract: Contract | null, readings: Reading[], rates: Rate[], today: string): PeriodOutcome {
  if (!contract) return { state: 'none', balance: null, hint: { title: 'Kein Abrechnungsjahr' }, start: '', lastDay: '', assumed: false, projection: null, plan: null };
  const { start, end } = estimateWindow(contract, today);
  const projection = calculateProjection(meter, contract, readings, rates, today);
  const hint = missing(projection, rates, readings, readingsInPeriod(contract, readings, today).length);
  const settled = contract.settlement_amount != null;
  const finished = periodIsFinished(contract, today);
  const balance = settled ? contract.settlement_amount! : hint ? null : projection!.difference;
  return {
    state: settled ? 'settled' : finished ? 'finished' : balance === null ? 'open' : 'forecast',
    balance, hint: settled ? null : hint, start, lastDay: shiftDate(end, -1), assumed: !contract.period_end, projection,
    plan: settled || finished || hint ? null : paymentPlan(rates, projection, today),
  };
}

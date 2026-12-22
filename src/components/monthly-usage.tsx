'use client';

import { shiftDate } from '@/lib/billing-period';
import type { MonthlyUsage } from '@/lib/calculations';
import { euro } from '@/lib/outcome';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog';

export const kwh = (value: number) => `${Math.round(value).toLocaleString('de-DE')} kWh`;
const monthName = (date: string) => new Intl.DateTimeFormat('de-DE', { month: 'long', timeZone: 'UTC' }).format(new Date(date));
const dayOfMonth = (date: string) => `${Number(date.slice(8))}.`;

/** Every month between readings, also from earlier billing years. `months`: newest first. */
export function MonthlyUsageDialog({ months }: { months: MonthlyUsage[] }) {
  const years = [...new Set(months.map(month => month.from.slice(0, 4)))];
  return <Dialog>
    <DialogTrigger className="text-action">Monatsverbrauch</DialogTrigger>
    <DialogContent className="monthly-usage">
      <DialogHeader>
        <DialogTitle>Monatsverbrauch</DialogTitle>
        <DialogDescription>Kosten mit Grundpreis.{months.some(month => month.estimated) && ' „ca.“ heißt: geschätzt, weil am Monatswechsel keine Ablesung liegt.'}</DialogDescription>
      </DialogHeader>
      <div className="monthly-usage-scroll" tabIndex={0} role="region" aria-label="Verbrauch und Kosten je Monat">
        <table>
          <thead className="sr-only"><tr><th scope="col">Monat</th><th scope="col">Verbrauch</th><th scope="col">Kosten</th></tr></thead>
          {years.map(year => <tbody key={year}>
            <tr><th scope="rowgroup" colSpan={3}>{year}</th></tr>
            {months.filter(month => month.from.startsWith(year)).map(({ from, to, complete, consumption, cost, estimated }) => <tr key={from}>
              <th scope="row">{monthName(from)}{!complete && <span> {dayOfMonth(from)} bis {dayOfMonth(shiftDate(to, -1))}</span>}</th>
              <td>{consumption === null ? 'Umrechnung fehlt' : `${estimated ? 'ca. ' : ''}${kwh(consumption)}`}</td>
              <td>{cost === null ? consumption !== null && 'Preis fehlt' : euro(cost)}</td>
            </tr>)}
          </tbody>)}
        </table>
      </div>
    </DialogContent>
  </Dialog>;
}

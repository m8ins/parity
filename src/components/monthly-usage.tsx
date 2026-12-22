'use client';

import { shiftDate } from '@/lib/billing-period';
import type { MonthlyUsage } from '@/lib/calculations';
import { euro, kwh } from '@/lib/outcome';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog';

/** Screen readers skip or misread "~", so they get the word. */
export function Usage({ value, estimated }: { value: number; estimated: boolean }) {
  return <>{estimated && <><span aria-hidden="true">~</span><span className="sr-only">etwa </span></>}{kwh(value)}</>;
}
const monthName = new Intl.DateTimeFormat('de-DE', { month: 'long', timeZone: 'UTC' });
const dayOfMonth = (date: string) => `${Number(date.slice(8))}.`;

/** Only rendered while the dialog is open. */
function MonthlyUsageTable({ months }: { months: MonthlyUsage[] }) {
  const years = [...new Set(months.map(month => month.from.slice(0, 4)))];
  return <div className="list-dialog-scroll" tabIndex={0} role="region" aria-label="Verbrauch und Kosten je Monat">
    <table>
      <thead className="sr-only"><tr><th scope="col">Monat</th><th scope="col">Verbrauch</th><th scope="col">Kosten</th></tr></thead>
      {years.map(year => <tbody key={year}>
        <tr><th scope="rowgroup" colSpan={3}>{year}</th></tr>
        {months.filter(month => month.from.startsWith(year)).map(({ from, to, coverage, consumption, cost, estimated }) => <tr key={from}>
          <th scope="row">{monthName.format(new Date(from))}{coverage !== 'month' && <span> {coverage === 'gap' ? 'mit Lücke' : `${dayOfMonth(from)} bis ${dayOfMonth(shiftDate(to, -1))}`}</span>}</th>
          <td>{consumption === null ? 'Umrechnung fehlt' : <Usage value={consumption} estimated={estimated} />}</td>
          <td>{cost === null ? consumption !== null && 'Preis fehlt' : euro(cost)}</td>
        </tr>)}
      </tbody>)}
    </table>
  </div>;
}

/** Every month between readings, also from earlier billing years. `months`: newest first. */
export function MonthlyUsageDialog({ months, open, onOpenChange }: { months: MonthlyUsage[]; open: boolean; onOpenChange: (open: boolean) => void }) {
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogTrigger className="text-action">Monatsverbrauch</DialogTrigger>
    <DialogContent className="list-dialog" aria-describedby={undefined}>
      <DialogHeader>
        <DialogTitle>Monatsverbrauch</DialogTitle>
      </DialogHeader>
      <MonthlyUsageTable months={months} />
    </DialogContent>
  </Dialog>;
}

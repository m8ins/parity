'use client';

import Link from 'next/link';
import { useMemo, useState, type RefObject } from 'react';
import { Balance, BalanceChart } from './balance-chart';
import { RatesDialog } from './history-lists';
import { ManageYearDialog } from './manage-year';
import { MonthlyUsageDialog, Usage } from './monthly-usage';
import { PaymentTrial } from './payment-trial';
import { ReadingsDialog } from './readings-dialog';
import { Button } from './ui/button';
import { balanceWords, longDay, periodOutcome, price } from '@/lib/outcome';
import { activeRate, monthlyUsage, usageProfile, type ProjectionResult } from '@/lib/calculations';
import { shiftDate } from '@/lib/billing-period';
import { addOneYear } from '@/lib/contracts';
import { formatDate } from '@/lib/date-utils';
import { costSeries } from '@/lib/payment-plan';
import { formatReading, readingUnit } from '@/lib/readings';
import { settleAction } from '@/lib/settle-year';
import type { LeaveGuard, MeterView } from '@/lib/meter-view';
import type { Conditions, Contract, Meter, Reading, ValueEntry } from '@/lib/types';

const settledYear = ({ period_start, period_end }: Contract) => {
  const from = period_start.slice(0, 4), to = period_end?.slice(0, 4);
  // The end is exclusive: a calendar year ends on 1 January of the next one.
  return !to || from === to || period_end === `${to}-01-01` ? from : `${from}/${to.slice(2)}`;
};

/** One sentence on what the remaining days are estimated from. */
function basisText(basis: ProjectionResult['basis'], seasonal: boolean) {
  if (basis === 'earlier-years') return 'Gerechnet mit deinem Verbrauch aus früheren Jahren, angepasst an den aktuellen.';
  if (basis === 'stated') return 'Gerechnet mit dem Jahresverbrauch deiner letzten Abrechnung, bis genug abgelesen ist.';
  return `Gerechnet mit deinem bisherigen Verbrauch${seasonal ? ' und dem üblichen Jahresverlauf' : ''}.`;
}

export function MeterOverview({ meter, contract, contracts, readings, rates, entries, ratesByContract, today, view, leaveGuard, onView, onLeave, onReload, onPeriodDone, onReadingDeleted }: {
  meter: Meter; contract: Contract | null; contracts: Contract[]; /** Newest first. */ readings: Reading[]; rates: Conditions[]; entries: ValueEntry[]; ratesByContract: Record<string, Conditions[]>; today: string;
  view: MeterView; leaveGuard: RefObject<LeaveGuard | null>; onView: (view: MeterView) => void; /** Closes the open dialog without asking its guard. */ onLeave: () => void;
  /** Loads what is stored now. False when that failed. */ onReload: () => Promise<boolean>; onPeriodDone: (saved?: Contract) => void; onReadingDeleted: (id: string) => void;
}) {
  const [trial, setTrial] = useState<number | null>(null);
  const [priceEdits, setPriceEdits] = useState(0);
  // Opening a dialog renders the page again; the forecast stays the same.
  const outcome = useMemo(() => periodOutcome(meter, contract, readings, rates, today), [meter, contract, readings, rates, today]);
  const { state, hint, projection, plan, lastDay, assumed } = outcome;
  const recorded = plan?.recorded ?? 0;
  const amount = trial ?? recorded;
  const trying = plan !== null && amount !== recorded;
  const balance = trying ? plan.balance(amount) : outcome.balance;
  // A settled year shows the real result; an estimate beside it would contradict it.
  const series = contract && projection && !hint && state !== 'settled'
    ? costSeries(projection) : null;
  const rate = contract ? activeRate(rates, today < contract.period_start ? contract.period_start : today > lastDay ? lastDay : today) : undefined;
  const unit = readingUnit(meter.type);
  const months = useMemo(() => monthlyUsage(meter, contracts, ratesByContract, readings, today), [meter, contracts, ratesByContract, readings, today]);
  const annual = projection?.projectedYearlyConsumption ?? null;
  const latest = readings.slice(0, 3);
  const action = settleAction(contract, contracts, today);
  // Without a recorded end the forecast goes on, and the bill is only offered beside it.
  const openEnd = !contract?.period_end;
  const settled = contracts.filter(item => item.settlement_amount != null).slice(0, 3);
  const when = !contract ? '' : state === 'settled' ? `abgerechnet${contract.settlement_date ? ` am ${formatDate(contract.settlement_date, 'de-DE')}` : ''}`
    : trying ? `mit ${price(amount)} ab ${longDay(plan.changeFrom)}`
      : `voraussichtlich am ${longDay(lastDay)}${assumed ? '. Das Ende ist angenommen, trag es ein, sobald du es kennst.' : ''}`;

  // Prices changed in the dialog make a tried payment and its messages outdated.
  const reloadPrices = () => { setTrial(null); setPriceEdits(count => count + 1); return onReload(); };
  const dialog = (name: MeterView) => ({
    open: view === name,
    onOpenChange: (open: boolean) => { if (open) onView(name); else if (leaveGuard.current?.() ?? true) onLeave(); },
  });

  return <>
    <div className="meter-answer">
      <div>
        <div>
          {state === 'finished' ? <>
            <h2 className="balance">Ist die Abrechnung da?</h2>
            <p className="meter-answer-when">Das Abrechnungsjahr ist seit {longDay(lastDay)} vorbei.{outcome.balance !== null && ` Die Prognose war ${balanceWords(outcome.balance).amount} ${balanceWords(outcome.balance).word}.`}</p>
          </> : balance !== null ? <>
            <h2 className="balance" aria-live="polite"><Balance value={balance} /></h2>
            <p className="meter-answer-when">{when}</p>
          </> : <>
            <h2 className="balance">{hint?.title}</h2>
            {hint?.next && <p className="meter-hint">{hint.next}</p>}
          </>}
        </div>
        {action && !openEnd && <div><Button variant="outline" asChild><Link href={action.href}>{action.label}</Link></Button></div>}
        {(annual !== null || months.length > 0) && <div>
          {series && <BalanceChart series={series} covered={projection!.projectedYearlyCost! + balance!} />}
          <div className="meter-usage">
            {annual !== null && <p>{shiftDate(lastDay, 1) === addOneYear(outcome.start) ? 'Jahresverbrauch' : 'Verbrauch im Zeitraum'} <Usage value={annual} estimated={projection!.basis !== null} /></p>}
            {months.length > 0 && <MonthlyUsageDialog months={months} {...dialog('months')} />}
          </div>
          {state === 'forecast' && projection!.basis && <p className="meter-hint">{basisText(projection!.basis, usageProfile(meter).seasonal)}</p>}
        </div>}
      </div>
      {contract && plan && <PaymentTrial key={`${contract.id}-${priceEdits}`} meter={meter} contract={contract} entries={entries} plan={plan} amount={amount} onAmount={setTrial} onReload={onReload} />}
      {state === 'forecast' && !plan && rate?.abschlag != null && <section className="payment-trial" aria-label="Abschlag">
        <h2 className="section-title">Abschlag</h2>
        <p className="meter-hint">aktuell {price(rate.abschlag)}{Math.round(outcome.balance!) < 0 && '. Für dieses Abrechnungsjahr ist es zu spät, ihn anzupassen.'}</p>
      </section>}
    </div>
    <div className="meter-facts">
      <section aria-label="Ablesungen"><h2 className="section-title">Ablesungen</h2>
        {latest.length > 0 ? <dl>{latest.map(reading => <div key={reading.id}><dt>{formatDate(reading.date, 'de-DE')}</dt><dd>{formatReading(reading.value)} {unit}</dd></div>)}</dl> : <p>Noch keine</p>}
        <ReadingsDialog unit={unit} readings={readings} addHref={`/ablesen?meter=${meter.id}${contract ? `&period=${contract.id}` : ''}`} leaveGuard={leaveGuard} onDeleted={onReadingDeleted} {...dialog('readings')} />
      </section>
      <section aria-label="Abrechnungen"><h2 className="section-title">Abrechnungen</h2>
        {settled.length > 0 ? <dl>{settled.map(item => {
          const { amount: sum, word } = balanceWords(item.settlement_amount!);
          return <div key={item.id}><dt>{settledYear(item)}</dt><dd>{sum} {word}</dd></div>;
        })}</dl> : <p>Noch keine</p>}
        {action && openEnd && <Link className="text-action" href={action.href}>{action.label}</Link>}
        {contract && <ManageYearDialog period={contract} contracts={contracts} entries={entries} today={today} leaveGuard={leaveGuard} onDone={onPeriodDone} onLeave={onLeave} {...dialog('manage')} />}
      </section>
      <section aria-label="Vertrag"><h2 className="section-title">Vertrag</h2>
        <dl>
          <div><dt>Anbieter</dt><dd>{contract?.provider || 'nicht eingetragen'}</dd></div>
          {rate && <><div><dt>Arbeitspreis</dt><dd>{rate.arbeitspreis === null ? 'nicht eingetragen' : `${formatReading(rate.arbeitspreis)} ct/kWh`}</dd></div>
            <div><dt>Grundpreis</dt><dd>{rate.grundpreis === null ? 'nicht eingetragen' : `${price(rate.grundpreis)}/Monat`}</dd></div></>}
        </dl>
        <RatesDialog contract={contract} rates={rates} entries={entries} isGas={meter.type === 'gas'} userId={meter.user_id} today={today} leaveGuard={leaveGuard} onReload={reloadPrices} onLeave={onLeave} {...dialog('rates')} />
      </section>
    </div>
  </>;
}

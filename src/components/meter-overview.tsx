'use client';

import { useState } from 'react';
import { Balance, BalanceChart } from './balance-chart';
import { PaymentTrial } from './payment-trial';
import { Button } from './ui/button';
import { balanceWords, longDay, periodOutcome, price } from '@/lib/outcome';
import { activeRate } from '@/lib/calculations';
import { formatDate } from '@/lib/date-utils';
import { balanceSeries } from '@/lib/payment-plan';
import { formatReading } from '@/lib/readings';
import type { MeterView } from '@/lib/meter-view';
import type { Contract, Meter, Rate, Reading } from '@/lib/types';

const settledYear = ({ period_start, period_end }: Contract) => {
  const from = period_start.slice(0, 4), to = period_end?.slice(0, 4);
  // The end is exclusive: a calendar year ends on 1 January of the next one.
  return !to || from === to || period_end === `${to}-01-01` ? from : `${from}/${to.slice(2)}`;
};

export function MeterOverview({ meter, contract, contracts, readings, rates, today, onView, onRates }: {
  meter: Meter; contract: Contract | null; contracts: Contract[]; readings: Reading[]; rates: Rate[]; today: string;
  onView: (view: MeterView) => void; onRates: (rates: Rate[]) => void;
}) {
  const [trial, setTrial] = useState<number | null>(null);
  const outcome = periodOutcome(meter, contract, readings, rates, today);
  const { state, hint, projection, plan, lastDay, assumed } = outcome;
  const recorded = plan ? plan.upcoming ?? plan.current : 0;
  const amount = trial ?? recorded;
  const trying = plan !== null && amount !== recorded;
  const balance = trying ? plan.balance(amount) : outcome.balance;
  // A settled year shows the real result; an estimate beside it would contradict it.
  const series = contract && projection && !hint && state !== 'settled'
    ? balanceSeries(contract, rates, projection, today, trying ? { amount, from: plan.changeFrom } : undefined) : null;
  const rate = contract ? activeRate(rates, today < contract.period_start ? contract.period_start : today > lastDay ? lastDay : today) : undefined;
  const unit = meter.type === 'gas' ? 'm³' : 'kWh';
  const latest = [...readings].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3);
  const settled = contracts.filter(item => item.settlement_amount != null).slice(0, 3);
  const when = !contract ? '' : state === 'settled' ? `abgerechnet${contract.settlement_date ? ` am ${formatDate(contract.settlement_date, 'de-DE')}` : ''}`
    : trying ? `mit ${price(amount)} ab ${longDay(plan.changeFrom)}`
      : `voraussichtlich am ${longDay(lastDay)}${assumed ? '. Das Ende ist angenommen, trag es ein, sobald du es kennst.' : ''}`;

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
        {state === 'finished' && <div><Button variant="outline" onClick={() => onView('manage')}>Abrechnung eintragen</Button></div>}
        {series && <div>
          <BalanceChart series={series} />
          <button type="button" className="text-action text-action-quiet" onClick={() => onView('understand')}>Verbrauch und Berechnung</button>
        </div>}
        {!series && projection && <div><button type="button" className="text-action text-action-quiet" onClick={() => onView('understand')}>Verbrauch und Berechnung</button></div>}
      </div>
      {contract && plan && <PaymentTrial key={contract.id} meter={meter} contract={contract} rates={rates} plan={plan} amount={amount} onAmount={setTrial} onRates={onRates} />}
      {state === 'forecast' && !plan && rate && <section className="payment-trial" aria-label="Abschlag">
        <h2 className="section-title">Abschlag</h2>
        <p className="meter-hint">aktuell {price(rate.abschlag)}{Math.round(outcome.balance!) < 0 && '. Für dieses Abrechnungsjahr ist es zu spät, ihn anzupassen.'}</p>
      </section>}
    </div>
    <div className="meter-facts">
      <section aria-label="Ablesungen"><h2 className="section-title">Ablesungen</h2>
        {latest.length > 0 ? <dl>{latest.map(reading => <div key={reading.id}><dt>{formatDate(reading.date, 'de-DE')}</dt><dd>{formatReading(reading.value)} {unit}</dd></div>)}</dl> : <p>Noch keine</p>}
        <button type="button" className="text-action" onClick={() => onView('readings')}>Alle Ablesungen</button>
      </section>
      <section aria-label="Abrechnungen"><h2 className="section-title">Abrechnungen</h2>
        {settled.length > 0 ? <dl>{settled.map(item => {
          const { amount: sum, word } = balanceWords(item.settlement_amount!);
          return <div key={item.id}><dt>{settledYear(item)}</dt><dd>{sum} {word}</dd></div>;
        })}</dl> : <p>Noch keine</p>}
        <button type="button" className="text-action" onClick={() => onView('manage')}>Abrechnungsjahr verwalten</button>
      </section>
      <section aria-label="Vertrag"><h2 className="section-title">Vertrag</h2>
        <dl>
          <div><dt>Anbieter</dt><dd>{contract?.provider || 'nicht eingetragen'}</dd></div>
          {rate && <><div><dt>Arbeitspreis</dt><dd>{formatReading(rate.arbeitspreis)} ct/kWh</dd></div>
            <div><dt>Grundpreis</dt><dd>{price(rate.grundpreis)}/Monat</dd></div></>}
        </dl>
        <button type="button" className="text-action" onClick={() => onView('rates')}>Preise und Abschlag</button>
      </section>
    </div>
  </>;
}

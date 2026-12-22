import Link from 'next/link';
import { Balance, BalanceAxis, BalanceChart } from './balance-chart';
import { balanceWords, euro, longDay, periodOutcome, price, type PeriodOutcome } from '@/lib/outcome';
import { activeRate } from '@/lib/calculations';
import { costSeries } from '@/lib/payment-plan';
import { localToday } from '@/lib/readings';
import { settleAddress, settleStep } from '@/lib/settle-year';
import type { Meter, MeterData, Rate } from '@/lib/types';

function when({ state, lastDay, assumed }: PeriodOutcome) {
  if (state === 'none') return null;
  if (state === 'settled') return 'abgerechnet';
  if (state === 'finished') return `seit ${longDay(lastDay)} vorbei`;
  return `bis ${longDay(lastDay)}${assumed ? ', angenommen' : ''}`;
}

function Footer({ outcome, rates, today, settle }: { outcome: PeriodOutcome; rates: Rate[]; today: string; /** Address of the billing flow. */ settle: string | null }) {
  const { state, plan, projection, hint } = outcome;
  if (state === 'none') return null;
  const forecast = projection?.difference != null && !hint ? balanceWords(projection.difference) : null;
  if (state === 'finished') return <div className="meter-card-foot">
    <span>{forecast ? `Prognose ${forecast.amount} ${forecast.word}` : 'Keine Prognose'}</span>
    <Link className="meter-card-action" href={settle!}>Abrechnung eintragen</Link>
  </div>;
  if (state === 'settled' && settle) return <div className="meter-card-foot">
    <span>Kein laufendes Jahr</span>
    <Link className="meter-card-action" href={settle}>Neues Jahr starten</Link>
  </div>;
  const abschlag = plan?.current ?? activeRate(rates, today)?.abschlag;
  if (abschlag === undefined) return null;
  const drop = plan?.recommended != null && plan.recommended <= plan.recorded ? plan.later.find(rate => rate.abschlag < plan.recorded) : undefined;
  return <div className="meter-card-foot">
    <span>Abschlag {plan?.upcoming != null ? `${price(plan.upcoming)} ab ${longDay(plan.changeFrom)}` : price(abschlag)}</span>
    {plan?.recommended != null
      ? <span className="meter-card-advice">{drop ? `ab ${longDay(drop.from)} zu niedrig` : `${euro(plan.recommended)} empfohlen`}</span>
      : outcome.balance !== null && Math.round(outcome.balance) >= 0 && state === 'forecast' && <span>reicht</span>}
    {state === 'forecast' && !plan && Math.round(outcome.balance!) < 0 && <span>zu spät zum Anpassen</span>}
  </div>;
}

export function ContractCard({ meter, meterData, asOf }: { meter: Meter; meterData: MeterData; asOf?: string }) {
  const today = asOf ?? localToday();
  const contract = meterData.contracts[0] ?? null;
  const rates = contract ? meterData.ratesByContract[contract.id] ?? [] : [];
  const outcome = periodOutcome(meter, contract, meterData.readings, rates, today);
  const { state, balance, hint, projection } = outcome;
  const series = state === 'forecast' && projection ? costSeries(projection) : null;
  return <section className="meter-card" data-meter-id={meter.id}>
    <div className="meter-card-head">
      <h2><Link href={`/meter/${meter.id}`}>{meter.name}</Link></h2>
      <span>{when(outcome)}</span>
    </div>
    {state === 'finished' ? <p>Ist die Abrechnung da?</p>
      : balance !== null ? <p className="balance"><Balance value={balance} /></p>
        : <p>{hint?.title}</p>}
    {series && <>
      <div className="meter-card-axis"><BalanceAxis balance={balance!} cost={projection!.projectedYearlyCost!} /></div>
      <div className="meter-card-chart"><BalanceChart series={series} covered={projection!.currentYearlyPayment!} /></div>
    </>}
    <Footer outcome={outcome} rates={rates} today={today} settle={contract && settleStep(contract, meterData.contracts, today) && settleAddress(meter.id, contract.id)} />
  </section>;
}

'use client';

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { Contract, Meter, Rate, Reading } from '@/lib/types';
import { calculateProjection, estimateWindow, readingsInPeriod, usageProfile, type ProjectionResult } from '@/lib/calculations';
import { formatDate } from '@/lib/date-utils';
import { periodIsFinished, shiftDate } from '@/lib/billing-period';
import { localToday } from '@/lib/meter-setup';
import { formatReading } from '@/lib/readings';
import { ContractChart } from './contract-chart';
import { ContractMonthlyTable } from './contract-monthly-table';

const money = (value: number) => `${value.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
const quantity = (value: number) => value.toLocaleString('de-DE', { maximumFractionDigits: 2 });
const date = (value: string) => formatDate(value, 'de-DE');
const outcome = (value: number) => value === 0 ? 'Keine Nachzahlung erwartet' : `${money(Math.abs(value))} ${value > 0 ? 'Erstattung' : 'Nachzahlung'}`;

function forecastHint(result: ProjectionResult | null, sampleCount: number, ambiguous: boolean) {
  if (ambiguous) return 'Konditionen sind für dasselbe Datum mehrfach erfasst. Bitte die Konditionshistorie prüfen.';
  if (!result) {
    if (sampleCount === 0) return 'Erfasse zwei Zählerstände für eine Prognose.';
    if (sampleCount === 1) return 'Noch eine Ablesung für die Prognose nötig.';
    return 'Ablesungen und Gasfaktoren prüfen: Die Prognose ist noch nicht möglich.';
  }
  if (result.projectedYearlyConsumption === null) return 'Noch zu früh für eine Prognose: Dafür fehlt Verbrauch aus der Heizzeit. Trage Zählerstände aus dem letzten Winter nach, zum Beispiel Anfangs- und Endstand deiner letzten Rechnung.';
  if (result.projectedYearlyCost === null) return 'Preise fehlen. Die Kosten sind noch nicht schätzbar.';
  if (result.difference === null) return 'Abschläge fehlen. Eine Nachzahlung ist noch nicht schätzbar.';
  return null;
}

export function PeriodUnderstanding({ meter, contract, readings, rates, compact = false, asOf, detailsHref }: {
  meter: Meter; contract: Contract | null; readings: Reading[]; rates: Rate[]; compact?: boolean; asOf?: string; detailsHref?: string;
}) {
  const summaryLink = (children: ReactNode) => compact && detailsHref
    ? <Link className="meter-outcome-link" href={detailsHref}><div className="meter-outcome-summary">{children}</div><ArrowRight className="meter-outcome-arrow" aria-hidden="true" /><span className="sr-only">Einschätzung ansehen</span></Link>
    : children;
  if (!contract) return summaryLink(<div className="forecast-empty"><p>Für die Prognose fehlt ein Abrechnungszeitraum.</p></div>);
  const today = asOf ?? localToday();
  const completed = periodIsFinished(contract, today);
  const { start, end } = estimateWindow(contract, today);
  const laterYear = start !== contract.period_start;
  const samples = readingsInPeriod(contract, readings, today);
  const first = samples[0], last = samples.at(-1);
  const result = calculateProjection(meter, contract, readings, rates, today);
  const settlement = contract.settlement_amount;
  const hasSettlement = settlement != null;
  const adjustable = !completed && !hasSettlement;
  const difference = result?.difference;
  const outcomeValue = hasSettlement ? settlement! : difference;
  const resultClass = `understand-result ${outcomeValue == null || outcomeValue === 0 ? 'understand-result-neutral' : outcomeValue < 0 ? 'understand-result-due' : 'understand-result-refund'}`;
  // Stored later conditions would end a newly entered payment again.
  const laterRates = result?.paymentChange && result.recommendedMonthlyPayment !== null
    ? rates.filter(rate => rate.effective_from > result.paymentChange!.from && rate.effective_from < end && rate.abschlag !== result.recommendedMonthlyPayment)
      .map(rate => rate.effective_from).sort() : [];
  const ambiguous = rates.some((rate, index) => rates.some((other, otherIndex) => index !== otherIndex && rate.effective_from === other.effective_from));
  const hint = forecastHint(result, samples.length, ambiguous);
  const OutcomeTitle = compact ? 'p' : 'h2';
  const lastDay = shiftDate(end, -1);
  const period = contract.period_end || laterYear
    ? `${date(start)} – ${date(lastDay)}${laterYear ? ' · angenommen' : ''}` : `Ab ${date(start)} · offen`;
  const { shares, seasonal } = usageProfile(meter);
  const unknownStart = result && samples.length > 1 && first.date !== start &&
    <p className="text-sm text-muted-foreground">Aus Ablesungen: Verbrauch seit {date(first.date)}. Davor unbekannt; die Hochrechnung gilt ab Zeitraumstart.</p>;
  return <section className={`understand ${compact ? 'understand-compact' : ''}`} aria-label={compact ? undefined : 'Verbrauch und Kosten verstehen'}>
    {compact && <p className="text-sm text-muted-foreground">{period}</p>}
    {compact && result && <section className="meter-card-chart" aria-label="Verbrauchsverlauf">
      <div className="understand-legend meter-chart-legend"><span>Aus Ablesungen</span><span>Hochrechnung</span></div>
      {unknownStart}
      <ContractChart data={result.chartData} unit="kWh" isGood compact />
    </section>}
    {summaryLink(<>
      {hasSettlement ? <div className={resultClass}>
      <OutcomeTitle className="understand-outcome numeric">{settlement === 0 ? 'Abrechnung ausgeglichen' : outcome(settlement!)}</OutcomeTitle>
      <p className="text-sm text-muted-foreground">Erfasste Schlussabrechnung{contract.settlement_date ? ` · ${date(contract.settlement_date)}` : ''}</p>
    </div> : difference != null ? <div className={resultClass}>
      <OutcomeTitle className="understand-outcome numeric">{difference === 0 ? outcome(difference) : `Voraussichtlich ${outcome(difference)}`}</OutcomeTitle>
    </div> : null}
    {!hasSettlement && hint && <div className="understand-result understand-result-neutral"><p>{hint}</p></div>}
    </>)}
    {!compact && <>
      {result && <Tabs key={contract.id} defaultValue="chart" className="understand-views">
        <div className="understand-view-toolbar">
          <div className="understand-legend text-sm"><span>Aus Ablesungen</span><span>Hochrechnung</span></div>
          <TabsList className="understand-view-switch" aria-label="Verbrauchsansicht">
            <TabsTrigger value="chart">Verlauf</TabsTrigger>
            <TabsTrigger value="monthly" data-view="monthly">Monatswerte</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="chart">
          <section className="understand-chart" aria-label="Verbrauchsverlauf">
            {unknownStart}
            <ContractChart data={result.chartData} unit="kWh" isGood />
          </section>
        </TabsContent>
        <TabsContent value="monthly">
          <p className="text-sm text-muted-foreground">Nur der durch Ablesungen abgedeckte Zeitraum. Teilmonate sind mit ihren genauen Daten aufgeführt. Verbrauch zwischen Ablesungen und Kosten sind geschätzt; „bis“ ist exklusiv.</p>
          <ContractMonthlyTable breakdown={result.monthlyBreakdown} />
        </TabsContent>
      </Tabs>}
      {result && <details className="understand-section"><summary>Kosten und Abschlag</summary>
        <dl className="understand-totals numeric">
          <div><dt>Geschätzte Kosten</dt><dd>{result.projectedYearlyCost === null ? 'Nicht berechenbar' : money(result.projectedYearlyCost)}</dd></div>
          <div><dt>Hinterlegte Abschläge</dt><dd>{result.currentYearlyPayment === null ? 'Nicht hinterlegt' : money(result.currentYearlyPayment)}</dd></div>
          <div><dt>Hochgerechneter Verbrauch</dt><dd>{result.projectedYearlyConsumption === null ? 'Nicht berechenbar' : `${quantity(result.projectedYearlyConsumption)} kWh`}</dd></div>
          {hasSettlement && difference != null && <div><dt>Prognose</dt><dd>{outcome(difference)}</dd></div>}
          {adjustable && result.paymentChange && result.recommendedMonthlyPayment !== null && <div><dt>Empfohlener Abschlag ab {date(result.paymentChange.from)}</dt><dd>{quantity(result.recommendedMonthlyPayment)} € / Monat</dd></div>}
          {adjustable && difference != null && difference >= 0 && <div><dt>Dein Abschlag</dt><dd>Reicht voraussichtlich</dd></div>}
        </dl>
        {adjustable && laterRates.length > 0 && <p className="text-sm text-muted-foreground">Der empfohlene Abschlag gilt bis zum Ende des Zeitraums. Trage ihn auch bei den Konditionen ab {laterRates.map(date).join(' und ')} ein.</p>}
        <p className="text-sm text-muted-foreground">Für den gesamten Zeitraum gerechnet, mit den hinterlegten Abschlägen. Tatsächliche Zahlungen sind nicht erfasst.</p>
      </details>}
      <details className="understand-section"><summary>Ablesungen</summary>
        {first ? <dl className="understand-totals numeric">
          <div><dt>{date(first.date)}</dt><dd>{formatReading(first.value)} {meter.type === 'gas' ? 'm³' : 'kWh'}</dd></div>
          {samples.length > 1 && <div><dt>{date(last!.date)}</dt><dd>{formatReading(last!.value)} {meter.type === 'gas' ? 'm³' : 'kWh'}</dd></div>}
          {result && samples.length > 1 && <div><dt>Verbrauch dazwischen</dt><dd>{meter.type === 'gas' && <>{formatReading(last!.value - first.value)} m³ → </>}{quantity(result.observedConsumption)} kWh</dd></div>}
          {!result && samples.length > 1 && last!.value >= first.value && <div><dt>Standdifferenz</dt><dd>{formatReading(last!.value - first.value)} {meter.type === 'gas' ? 'm³' : 'kWh'}</dd></div>}
        </dl> : <p>Noch keine Ablesung in diesem Zeitraum.</p>}
        {samples.length > 0 && <p className="text-sm text-muted-foreground">{samples.length} {samples.length === 1 ? 'Ablesung' : 'Ablesungen'} im Zeitraum{last?.date === end ? ' · einschließlich Abschlussstand' : ''}.</p>}
      </details>
      <details className="understand-section"><summary>Wie wird gerechnet?</summary>
        <p>Stand: {date(today)}.{result ? ` Basis: Ablesungen vom ${date(result.basisStart)} bis ${date(result.basisEnd)}.` : 'Mindestens zwei Ablesungen an verschiedenen Tagen sind nötig.'}</p>
        <p>Gemessener Verbrauch steht fest, nur die übrigen Tage werden geschätzt: nach deinem Verbrauch im Vorjahr, angepasst an den aktuellen. Fehlt das Vorjahr, gilt diese Monatsverteilung: {seasonal ? 'Saisonale' : 'Gleichmäßige'} {meter.type === 'gas' ? 'Gasverteilung' : 'Stromverteilung'}. {meter.type === 'gas' ? 'Gasstände werden mit dem jeweils gültigen Faktor von m³ in kWh umgerechnet.' : ''} Die Hochrechnung gilt für den gesamten Zeitraum.</p>
        {seasonal && <p className="numeric">Jan–Dez: {shares!.map(share => `${quantity(share * 100)} %`).join(' · ')}</p>}
        <p>Preise und Abschläge gelten ab ihrem Gültigkeitstag. Monatsbeträge werden pro Tag mit × 12 / Kalendertage des Jahres verrechnet. Der empfohlene Abschlag verteilt die noch offenen Kosten auf die Monate ab dem nächsten Monatsersten, auf ganze Euro aufgerundet. Der laufende Monat gilt als bezahlt.</p>
        <p>Monatswerte sind linear interpoliert. Ihre Kostensumme kann bei Preiswechseln von der saisonalen Hochrechnung abweichen. Eine erfasste Schlussabrechnung zeigt das tatsächliche Ergebnis.</p>
        {contract.period_end
          ? <p>Abrechnungszeitraum bis einschließlich {date(lastDay)}. Eine Ablesung am Folgetag zählt als Abschlussstand.</p>
          : <p>
            Das Zeitraumende ist offen. Für diese Schätzung rechnen wir vom {date(start)} bis einschließlich {date(lastDay)} mit einem Jahr.
            {laterYear && <> Dein Zeitraum läuft seit dem {date(contract.period_start)}; frühere Jahre erscheinen erst wieder, wenn du ihr Ende festlegst und einen neuen Zeitraum anlegst.</>}
            {' '}Das ist kein eingetragenes Ende; spätere Konditionen bleiben gespeichert und werden bei einer Erweiterung des Berechnungszeitraums berücksichtigt.
          </p>}
      </details>
    </>}
  </section>;
}

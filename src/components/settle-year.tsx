'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { exclusiveEnd, shiftDate, validPeriodEnd } from '@/lib/billing-period';
import { formatDate } from '@/lib/date-utils';
import { conditionFields, type ConditionKey, type ConditionValues } from '@/lib/conditions';
import { formatPeriodLabel } from '@/lib/contracts';
import { meterAddress } from '@/lib/meter-view';
import { localToday, setupNumber } from '@/lib/meter-setup';
import { balanceText, euro, longDay } from '@/lib/outcome';
import { checkReading, noCheck } from '@/lib/reading-check';
import { loadReadingDraft, type ReadingDraft } from '@/lib/reading-request';
import { formatReading, readingUnit } from '@/lib/readings';
import { initialLastDay, initialStart, isNewestPeriod, nextErrors, nextOutcome, nextRequest, nextValues, nextYear, saveNext, saveResult, settledForecast, settleStep, startError, startIsFixed, type NextRequest, type ResultRequest, type ResultSaved, type SaveFailure } from '@/lib/settle-year';
import { createClient } from '@/lib/supabase/client';
import type { Contract, Meter, MeterData } from '@/lib/types';
import { Balance } from './balance-chart';
import { FlowField } from './flow-field';
import { FlowHead } from './flow-head';
import { Button } from './ui/button';
import { SegmentedControl } from './ui/segmented-control';
import { useUnloadGuard } from './use-unload-guard';

export const failures: Record<SaveFailure, string> = {
  changed: 'Der Zähler wurde inzwischen geändert. Lade die Seite neu und prüfe deine Angaben.',
  rejected: 'Die Angaben wurden abgelehnt. Prüfe sie und speichere noch einmal.',
  uncertain: 'Noch nicht bestätigt. Speichere noch einmal, es wird nichts doppelt angelegt.',
  unsent: 'Nicht gesendet. Prüfe deine Verbindung oder melde dich neu an.',
  storage: 'Dein Browser erlaubt keinen Sitzungsspeicher. Ohne ihn wird nichts gesendet.',
};
/** Below this, the bill and Parity's own figure count as the same. */
const NOTABLE_DIFFERENCE = 25;

/** Enters a finished year's bill, then starts the next year. */
export function SettleYear({ userId, meter, data, period: initial, asOf, startNow = false, isPreview = false }: {
  userId: string; meter: Meter; data: MeterData; period: Contract; asOf?: string; /** Skips the bill, it can follow later. */ startNow?: boolean; isPreview?: boolean;
}) {
  const router = useRouter();
  const [today] = useState(() => asOf ?? localToday());
  // Kept here: refreshing the pages behind this one must not touch the open form.
  const [period, setPeriod] = useState(initial);
  const [readings, setReadings] = useState(data.readings);
  const contracts = data.contracts.map(item => item.id === period.id ? period : item);
  const props = { userId, meter, period, today, isPreview, data: { ...data, contracts, readings }, back: meterAddress(meter.id, 'overview', period.id) };
  /** Takes over what is stored, also when a later part of the request failed. */
  function resultSaved({ status, period: saved, readingSaved }: ResultSaved, closing: ReadingDraft | null) {
    if (closing && readingSaved) setReadings(previous => previous.some(item => item.date === closing.payload.date) ? previous
      : [...previous, { ...closing.payload, id: closing.requestId, created_at: '' }]);
    setPeriod(saved);
    // Without a connection, refreshing would reload the page and lose what is typed.
    if (status !== 'saved') return;
    if (!settleStep(saved, contracts, today)) router.replace(props.back);
    router.refresh();
  }
  const billed = settleStep(period, contracts, today) === 'next';
  return billed || startNow ? <NextYear {...props} billed={billed} arrived={period !== initial} /> : <Result {...props} hasNext={isNewestPeriod(period, contracts)} onResult={resultSaved} />;
}

interface StepProps { userId: string; meter: Meter; data: MeterData; period: Contract; today: string; /** Where leaving leads. */ back: string; isPreview: boolean }

function Title({ children, step, lead, focus = false }: { children: string; step?: number; lead: string; focus?: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (focus) { window.scrollTo(0, 0); heading.current?.focus({ preventScroll: true }); } }, [focus]);
  return <div>
    <div className="setup-title"><h2 ref={heading} tabIndex={-1}>{children}</h2>{step && <span>{step} von 2</span>}</div>
    <p className="setup-hint">{lead}</p>
  </div>;
}
function Submit({ failure, busy, isPreview, children }: { failure: SaveFailure | null; busy: boolean; isPreview: boolean; children: string }) {
  return <>
    {isPreview && <p className="setup-hint">Das ist eine Vorschau. Was du speicherst, kann trotzdem in deiner echten Parity-App erscheinen.</p>}
    {failure && <p className="form-error" role="alert">{failures[failure]}</p>}
    <Button type="submit" disabled={busy}>{busy ? 'Wird gespeichert …' : failure === 'uncertain' ? 'Noch einmal speichern' : children}</Button>
  </>;
}
const focusField = (id: string) => requestAnimationFrame(() => document.getElementById(id)?.focus());

function Result({ userId, meter, data, period, today, back, isPreview, hasNext, onResult }: StepProps & { /** A new year follows. */ hasNext: boolean; onResult: (result: ResultSaved, closing: ReadingDraft | null) => void }) {
  const [lastDay, setLastDay] = useState(() => initialLastDay(period));
  // Read on the last evening instead of the next morning: the same value.
  const suggestion = (day: string) => { const reading = data.readings.find(item => item.date === day); return reading ? formatReading(reading.value) : ''; };
  const suggested = suggestion(lastDay);
  const [value, setValue] = useState(suggested);
  const [accepted, setAccepted] = useState(false);
  const [kind, setKind] = useState('');
  const [amount, setAmount] = useState('');
  const [errors, setErrors] = useState<{ lastDay?: string; value?: string; kind?: string; amount?: string }>({});
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<ResultRequest | null>(null);
  const inFlight = useRef(false);
  const pending = failure === 'uncertain', locked = busy || pending;
  const unit = readingUnit(meter.type);
  const dirty = value !== suggested || kind !== '' || amount.trim() !== '' || lastDay !== initialLastDay(period);

  const morningAfter = validPeriodEnd(lastDay, period.period_start) ? exclusiveEnd(lastDay) : null;
  const end = morningAfter && morningAfter <= today ? morningAfter : null;
  // The closing reading belongs to the morning after the last day.
  const existing = end ? data.readings.find(reading => reading.date === end) : undefined;
  const check = useMemo(() => end && !existing
    // An open year ends with this reading; otherwise it would be judged by the next one.
    ? checkReading(meter, { ...data, contracts: data.contracts.map(item => item.id === period.id ? { ...item, period_end: end } : item) }, end, value)
    : noCheck, [meter, data, period, end, existing, value]);
  const doubtful = check.problem?.kind === 'confirm' && !accepted;
  const closing = existing || doubtful ? null : check.value;
  const forecast = useMemo(() => end && (existing || closing !== null) ? settledForecast(meter, period, end, data.readings, data.ratesByContract[period.id] ?? [], today, closing) : null,
    [meter, period, end, existing, closing, data, today]);
  const sum = setupNumber(amount), balance = kind && Number.isFinite(sum) ? (kind === 'due' ? -sum : sum) : null;
  const difference = forecast !== null && balance !== null ? Math.abs(balance - forecast) : 0;
  const calculated = forecast === null ? '' : `Parity kommt damit auf ${balanceText(forecast)}.`;

  useUnloadGuard(dirty || busy);
  const edit = <T,>(set: (value: T) => void, key: keyof typeof errors) => (next: T) => { set(next); setErrors(previous => ({ ...previous, [key]: undefined })); setFailure(null); };
  const changeValue = edit(setValue, 'value'), changeAmount = edit(setAmount, 'amount'), changeKind = edit(setKind, 'kind'), changeDay = edit(setLastDay, 'lastDay');

  /** An open request for this meter from "Ablesen" would be overwritten, so it goes first. */
  function readingDraft(date: string): ReadingDraft | null | 'other' {
    if (existing) return null;
    const payload = { meter_id: meter.id, date, value: check.value! };
    try {
      const open = loadReadingDraft(userId, meter.id);
      if (open) return open.payload.date === date && open.payload.value === payload.value ? open : 'other';
    } catch { return 'other'; }
    return { requestId: crypto.randomUUID(), payload, displayValue: value };
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    if (!pending) {
      const problems: typeof errors = {};
      if (!end) problems.lastDay = 'Bitte einen Tag zwischen Beginn und gestern eingeben.';
      else if (!existing) {
        if (!value.trim()) problems.value = 'Bitte den Stand von der Abrechnung eintragen.';
        else if (check.value === null) problems.value = check.problem!.text;
      }
      if (!kind) problems.kind = 'Bitte Nachzahlung oder Erstattung wählen.';
      if (!Number.isFinite(sum)) problems.amount = amount.trim() ? 'Nur Ziffern eingeben, Nachkommastellen mit Komma.' : 'Bitte eintragen.';
      const first = (['lastDay', 'value', 'kind', 'amount'] as const).find(key => problems[key]);
      setErrors(problems);
      if (first || doubtful) { focusField(`settle-${first ?? 'value'}`); return; }
      const reading = readingDraft(end!);
      if (reading === 'other') { setErrors({ value: 'Ein früherer Stand ist noch nicht bestätigt. Speichere ihn zuerst unter „Ablesen“.' }); return; }
      request.current = { period, end: end!, reading, amount: balance!, date: today };
    }
    inFlight.current = true; setBusy(true); setFailure(null);
    const sent = request.current!, result = await saveResult(createClient(), userId, sent, pending);
    inFlight.current = false; setBusy(false);
    if (result.status !== 'saved') setFailure(result.status);
    onResult(result, sent.reading);
  }

  return <main className="parity-page flow-page" data-steps>
    <FlowHead title="Abrechnung" back={back} busy={busy} dirty={dirty} pending={pending} stay={pending ? 'Jetzt prüfen' : 'Weiter eintragen'}
      discardText="Deine Abrechnung ist noch nicht gespeichert." pendingText="Ob deine Abrechnung gespeichert wurde, ist noch offen. Öffne sie später noch einmal, um es zu prüfen." />
    <form className="setup-body" onSubmit={submit} noValidate aria-busy={busy}>
      <Title step={hasNext ? 1 : undefined} lead={formatPeriodLabel(end ? { ...period, period_end: end } : period)}>{meter.name}</Title>
      <div className="setup-fields">
        {!period.period_end && <FlowField id="settle-lastDay" label="Abgerechnet bis" type="date" min={period.period_start} value={lastDay} readOnly={locked} error={errors.lastDay} onChange={event => { changeDay(event.target.value); if (value === suggested) setValue(suggestion(event.target.value)); setAccepted(false); }} />}
        {existing ? <FlowField id="settle-value" label="Zählerstand am Ende" unit={unit} value={formatReading(existing.value)} readOnly hint={`Schon abgelesen am ${longDay(existing.date)}. ${calculated}`} />
          : <div>
            <FlowField id="settle-value" label="Zählerstand am Ende" unit={unit} live value={value} readOnly={locked} onChange={event => { changeValue(event.target.value); setAccepted(false); }}
              error={errors.value ?? (doubtful || check.problem?.kind === 'error' ? check.problem!.text : undefined)} hint={calculated} />
            {doubtful && !errors.value && <button type="button" className="text-action" onClick={() => setAccepted(true)}>Stimmt so</button>}
          </div>}
        <div className="setup-field">
          <span id="settle-kind-label">Ergebnis laut Abrechnung</span>
          <SegmentedControl id="settle-kind" aria-labelledby="settle-kind-label" aria-describedby={errors.kind && 'settle-kind-note'} value={kind} onValueChange={changeKind} disabled={locked}
            options={[{ value: 'due', label: 'Nachzahlung' }, { value: 'refund', label: 'Erstattung' }]} />
          {errors.kind && <p className="form-error" id="settle-kind-note">{errors.kind}</p>}
        </div>
        <FlowField id="settle-amount" label="Betrag" unit="€" live value={amount} readOnly={locked} error={errors.amount} onChange={event => changeAmount(event.target.value)}
          hint={difference > NOTABLE_DIFFERENCE ? `${euro(difference)} Unterschied zu Parity. Haben sich die Preise geändert?` : undefined} />
      </div>
      <Submit failure={failure} busy={busy} isPreview={isPreview}>{hasNext ? 'Speichern und weiter' : 'Speichern'}</Submit>
    </form>
  </main>;
}

function NextYear({ userId, meter, data, period, today, back, isPreview, billed, arrived }: StepProps & { /** The second step after the bill. */ billed: boolean; /** Straight from the first step. */ arrived: boolean }) {
  const router = useRouter();
  const gas = meter.type === 'gas', rates = data.ratesByContract[period.id] ?? [];
  const [firstDay] = useState(() => initialStart(period, today));
  const [start, setStart] = useState(firstDay);
  const [provider, setProvider] = useState(period.provider ?? '');
  const [edited, setEdited] = useState<Partial<ConditionValues>>({});
  const [errors, setErrors] = useState<ReturnType<typeof nextErrors>>({});
  const [failure, setFailure] = useState<SaveFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef<NextRequest | null>(null);
  const inFlight = useRef(false);
  const pending = failure === 'uncertain', locked = busy || pending;
  const fixed = startIsFixed(period), problem = startError(period, start);
  // While the date is being typed, the rest of the page keeps to the suggested one.
  const from = problem ? firstDay : start;
  const stored = nextValues(rates, from), values: ConditionValues = { ...stored, ...edited };
  const input = { start, provider, values };
  const dirty = start !== firstDay || provider !== (period.provider ?? '') || conditionFields.some(({ key }) => values[key] !== stored[key]);
  const { end, later } = nextYear(period, rates, from);
  const { outcome, even } = nextOutcome(meter, period, data.readings, rates, { ...input, start: from }, today);
  const month = new Intl.DateTimeFormat('de-DE', { month: 'long', timeZone: 'UTC' }).format(new Date(from));
  const fields: { key: ConditionKey; label: string }[] = [{ key: 'arbeitspreis', label: 'Arbeitspreis' }, { key: 'grundpreis', label: 'Grundpreis' }, ...(gas ? [{ key: 'umrechnungsfaktor' as const, label: 'Umrechnung' }] : [])];

  useUnloadGuard(dirty || busy || pending);
  const changed = (key: keyof typeof errors) => { setErrors(previous => ({ ...previous, [key]: undefined })); setFailure(null); };
  const change = (key: ConditionKey, value: string) => { setEdited(previous => ({ ...previous, [key]: value })); changed(key); };
  const field = (key: ConditionKey, label: string) => <FlowField key={key} id={`settle-${key}`} label={label} unit={conditionFields.find(item => item.key === key)!.unit}
    value={values[key]} readOnly={locked} error={errors[key]} onChange={event => change(key, event.target.value)} />;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    if (!pending) {
      const problems = nextErrors(period, data.contracts, rates, input, gas);
      setErrors(problems);
      const first = (['start', 'abschlag', ...fields.map(item => item.key)] as const).find(key => problems[key]);
      if (first) focusField(`settle-${first}`);
      if (Object.keys(problems).length) return;
      request.current = nextRequest(period, data.contracts, rates, input, gas);
    }
    inFlight.current = true; setBusy(true); setFailure(null);
    const status = await saveNext(createClient(), userId, request.current!, pending);
    if (status !== 'saved') { inFlight.current = false; setBusy(false); setFailure(status); return; }
    // Stays busy until the meter page shows the new year.
    router.replace(meterAddress(meter.id, 'overview')); router.refresh();
  }

  const other = (fixed ? errors.start : undefined) ?? errors.end;
  return <main className="parity-page flow-page" data-steps>
    <FlowHead title={billed ? 'Abrechnung' : meter.name} back={back} busy={busy} dirty={dirty || pending} pending={pending} stay={pending ? 'Jetzt prüfen' : 'Weiter eintragen'}
      discardText={billed ? 'Die Abrechnung ist gespeichert, das neue Jahr noch nicht. Du kannst es später starten.' : 'Das neue Jahr ist noch nicht gespeichert.'} pendingText="Ob das neue Jahr gespeichert wurde, ist noch offen. Öffne den Zähler später noch einmal, um es zu prüfen." />
    <form className="setup-body" onSubmit={submit} noValidate aria-busy={busy}>
      <Title step={billed ? 2 : undefined} focus={arrived} lead={formatPeriodLabel({ ...period, provider: provider.trim(), period_start: from, period_end: end ?? undefined })}>Neues Abrechnungsjahr</Title>
      <div>{outcome.balance !== null ? <>
        <p className="balance" aria-live="polite"><Balance value={outcome.balance} /></p>
        <p className="setup-hint">voraussichtlich bei gleichem Verbrauch</p>
      </> : <p className="setup-hint">Noch keine Prognose</p>}</div>
      <div className="setup-fields">
        {!fixed && <FlowField id="settle-start" label="Beginn" type="date" max={period.period_end} value={start} readOnly={locked} error={errors.start}
          hint={problem || start === period.period_end ? undefined : `Das bisherige Jahr endet damit am ${formatDate(shiftDate(start, -1), 'de-DE')}.`}
          onChange={event => { setStart(event.target.value); changed('start'); }} />}
        <FlowField id="settle-provider" label="Anbieter" value={provider} readOnly={locked} onChange={event => { setProvider(event.target.value); changed('provider'); }} />
        <div>
          {field('abschlag', `Abschlag ab ${month}`)}
          {even !== null && !locked && setupNumber(values.abschlag) !== even && <button type="button" className="text-action" onClick={() => change('abschlag', formatReading(even))}>{formatReading(even)} € gleicht aus</button>}
          <p className="setup-hint">Den Abschlag änderst du bei deinem Anbieter.</p>
        </div>
        {fields.map(({ key, label }) => field(key, label))}
        {later.length > 0 && <p className="setup-hint">{later.length === 1 ? 'Deine Änderung' : 'Deine Änderungen'} ab {later.map(rate => longDay(rate.effective_from)).join(' und ')} {later.length === 1 ? 'gilt' : 'gelten'} weiter.</p>}
        {other && <p className="form-error" role="alert">{other}</p>}
      </div>
      <Submit failure={failure} busy={busy} isPreview={isPreview}>Jahr starten</Submit>
    </form>
  </main>;
}

'use client';

import * as RadioGroup from '@radix-ui/react-radio-group';
import { ChevronLeft, Flame, Zap } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { initialSetupValues, loadSetupDraft, localToday, sendSetup, setupDraft, setupOutcome, setupSteps, typeName, validateSetup, type SetupDraft, type SetupErrors, type SetupField } from '@/lib/meter-setup';
import { longDay } from '@/lib/outcome';
import { readingUnit } from '@/lib/readings';
import { createClient } from '@/lib/supabase/client';
import type { MeterType } from '@/lib/types';
import { Balance } from './balance-chart';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { Input } from './ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from './ui/input-group';
import { useUnloadGuard } from './use-unload-guard';

const steps = [
  { title: 'Zähler', lead: 'Was liest du ab?' },
  { title: 'Vertrag', lead: 'Die Preise gibt dein Anbieter vor.' },
  { title: 'Abrechnungsjahr', lead: 'Das meiste steht auf der letzten Abrechnung.' },
];
const SUMMARY = steps.length;
const failures = {
  rejected: 'Die Angaben wurden abgelehnt. Prüfe sie und speichere noch einmal.',
  uncertain: 'Noch nicht bestätigt. Speichere noch einmal, es entsteht kein zweiter Zähler.',
  storage: 'Dein Browser erlaubt keinen Sitzungsspeicher. Ohne ihn wird nichts gesendet.',
};

function fieldText(key: Exclude<SetupField, 'type'>, unit: string): { label: string; unit?: string; hint?: string } {
  switch (key) {
    case 'name': return { label: 'Name' };
    case 'provider': return { label: 'Anbieter (optional)' };
    case 'arbeitspreis': return { label: 'Arbeitspreis', unit: 'ct/kWh' };
    case 'grundpreis': return { label: 'Grundpreis', unit: '€/Monat' };
    case 'umrechnungsfaktor': return { label: 'Umrechnung', unit: 'kWh/m³', hint: 'Brennwert mal Zustandszahl, steht auf der Abrechnung.' };
    case 'start': return { label: 'Beginn' };
    case 'abschlag': return { label: 'Abschlag', unit: '€/Monat' };
    case 'reading_start': return { label: 'Zählerstand zu Beginn', unit };
    case 'reading_today': return { label: 'Zählerstand heute', unit, hint: 'Mit beiden Ständen siehst du gleich eine Prognose.' };
  }
}

/** Meter, contract and billing year on their own steps, then the forecast before saving. */
export function MeterSetup({ userId, isPreview = false }: { userId: string; isPreview?: boolean }) {
  const router = useRouter();
  const [today, setToday] = useState(localToday);
  const [values, setValues] = useState(initialSetupValues);
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<SetupErrors>({});
  const [failure, setFailure] = useState<keyof typeof failures | null>(null);
  const [busy, setBusy] = useState(false);
  const [savedWithoutReading, setSavedWithoutReading] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const draft = useRef<SetupDraft | null>(null);
  const inFlight = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const pending = failure === 'uncertain';
  const locked = busy || pending || savedWithoutReading !== null;
  const initial = initialSetupValues();
  const dirty = savedWithoutReading === null && (step > 0 || (Object.keys(initial) as SetupField[]).some(key => key !== 'type' && key !== 'name' && values[key] !== initial[key])
    || values.name !== typeName[values.type]);

  // Session storage exists only in the browser: restore an unconfirmed request after mounting.
  useEffect(() => {
    const stored = loadSetupDraft(userId);
    if (!stored) return;
    draft.current = stored;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setValues(stored.values); setToday(stored.today); setStep(SUMMARY); setFailure('uncertain');
  }, [userId]);

  // The browser's back button leads to the previous step instead of losing the input.
  useEffect(() => {
    const follow = (event: PopStateEvent) => {
      if (locked) return;
      const problems = validateSetup(values, today);
      const firstOpen = setupSteps(values, today).findIndex(keys => keys.some(key => problems[key]));
      const target = Number(event.state?.setupStep ?? 0);
      setErrors({}); setFailure(null);
      setStep(firstOpen < 0 ? target : Math.min(target, firstOpen));
    };
    window.addEventListener('popstate', follow);
    return () => window.removeEventListener('popstate', follow);
  }, [locked, today, values]);

  useUnloadGuard(dirty || busy);
  const focusHeading = () => requestAnimationFrame(() => { window.scrollTo(0, 0); heading.current?.focus({ preventScroll: true }); });

  function change(key: SetupField, value: string) {
    setValues(previous => ({ ...previous, [key]: value,
      // The suggested name follows the type until someone types their own.
      ...(key === 'type' && previous.name === typeName[previous.type] && { name: typeName[value as MeterType] }) }));
    setErrors(previous => ({ ...previous, [key]: undefined, ...(key === 'reading_start' && { reading_today: undefined }) }));
    setFailure(null);
  }
  function back() {
    // Each step forward added a history entry; take it back instead of stacking more.
    if (window.history.state?.setupStep === step) window.history.back();
    else { setStep(step - 1); setErrors({}); setFailure(null); }
    focusHeading();
  }
  /** Shows the first step from `from` to `to` that still has a problem. */
  function check(from: number, to: number) {
    const problems = validateSetup(values, today);
    const fields = setupSteps(values, today);
    for (let index = from; index <= to; index++) {
      const first = fields[index].find(key => problems[key]);
      if (!first) continue;
      setStep(index);
      setErrors(Object.fromEntries(fields[index].map(key => [key, problems[key]])));
      requestAnimationFrame(() => document.getElementById(`setup-${first}`)?.focus());
      return false;
    }
    return true;
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    if (step < SUMMARY) {
      if (!check(step, step)) return;
      window.history.pushState({ ...window.history.state, setupStep: step + 1 }, '');
      setStep(step + 1); setErrors({}); focusHeading();
      return;
    }
    if (!pending && !check(0, SUMMARY - 1)) return;
    inFlight.current = true; setBusy(true); setFailure(null);
    draft.current = pending && draft.current ? draft.current : setupDraft(values, today);
    const result = await sendSetup(createClient(), userId, draft.current);
    inFlight.current = false; setBusy(false);
    if (result.status !== 'saved') { setFailure(result.status); return; }
    router.refresh();
    if (result.readingSaved) router.replace('/');
    else { setSavedWithoutReading(result.meterId); focusHeading(); }
  }

  function field(key: Exclude<SetupField, 'type'>) {
    const { label, unit, hint } = fieldText(key, readingUnit(values.type));
    const id = `setup-${key}`, error = errors[key];
    const props = { id, value: values[key], autoComplete: 'off', 'aria-invalid': Boolean(error), 'aria-describedby': error || hint ? `${id}-note` : undefined,
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => change(key, event.target.value) };
    return <div className="setup-field" key={key}>
      <label htmlFor={id}>{label}</label>
      {unit ? <InputGroup><InputGroupInput {...props} inputMode="decimal" /><InputGroupAddon align="inline-end"><InputGroupText>{unit}</InputGroupText></InputGroupAddon></InputGroup>
        : <Input {...props} {...(key === 'start' && { type: 'date', max: today })} />}
      {(error || hint) && <p className={error ? 'form-error' : 'setup-hint'} id={`${id}-note`}>{error || hint}</p>}
    </div>;
  }

  if (savedWithoutReading !== null) return <main className="parity-page flow-page">
    <div className="setup-body">
      <div><h1 ref={heading} tabIndex={-1}>{values.name} ist angelegt</h1>
        <p className="setup-hint">Nur der Stand von heute ist noch nicht gespeichert. Trag ihn unter „Ablesen“ ein.</p></div>
      <Button asChild><Link href={`/ablesen?meter=${savedWithoutReading}`}>Stand eintragen</Link></Button>
      <Link href="/" className="text-action text-action-quiet">Zur Übersicht</Link>
    </div>
  </main>;

  const outcome = step === SUMMARY ? setupOutcome(values, today) : null;
  const unit = readingUnit(values.type);
  return <main className="parity-page flow-page">
    <div className="flow-page-head">
      <h1>Zähler hinzufügen</h1>
      <Link href="/" className="text-action" aria-disabled={busy} onClick={event => { if (busy) event.preventDefault(); else if (dirty) { event.preventDefault(); setLeaving(true); } }}>Abbrechen</Link>
    </div>
    <form className="setup-body" onSubmit={submit} noValidate aria-busy={busy}>
      <div>
        {step > 0 && !locked && <button type="button" className="back-link" onClick={back}><ChevronLeft aria-hidden="true" />{steps[step - 1].title}</button>}
        <div className="setup-title">
          <h2 ref={heading} tabIndex={-1}>{outcome ? values.name : steps[step].title}</h2>
          {!outcome && <span>{step + 1} von {steps.length}</span>}
        </div>
        {outcome ? outcome.balance !== null ? <>
          <p className="balance"><Balance value={outcome.balance} /></p>
          <p className="setup-hint">voraussichtlich am {longDay(outcome.lastDay)}</p>
        </> : <>
          <p>{outcome.hint?.title}</p>
          {outcome.hint?.next && <p className="setup-hint">{outcome.hint.next}</p>}
        </> : <p className="setup-hint">{steps[step].lead}</p>}
      </div>
      {step === 0 && <RadioGroup.Root className="setup-types" aria-label="Art" value={values.type} onValueChange={value => change('type', value)}>
        {([['electricity', Zap], ['gas', Flame]] as const).map(([type, Icon]) =>
          <RadioGroup.Item key={type} value={type} className="setup-type"><Icon aria-hidden="true" />{typeName[type]}</RadioGroup.Item>)}
      </RadioGroup.Root>}
      {!outcome && <div className="setup-fields">{setupSteps(values, today)[step].map(key => key !== 'type' && field(key))}</div>}
      {outcome && <dl className="setup-summary">
        {[
          ['Anbieter', values.provider.trim() || 'nicht eingetragen'],
          ['Arbeitspreis', `${values.arbeitspreis} ct/kWh`],
          ['Grundpreis', `${values.grundpreis} €/Monat`],
          ...(values.type === 'gas' ? [['Umrechnung', `${values.umrechnungsfaktor} kWh/m³`]] : []),
          ['Abrechnungsjahr', `ab ${longDay(values.start)}`],
          ['Abschlag', `${values.abschlag} €/Monat`],
          ...(values.reading_start.trim() ? [['Zählerstand zu Beginn', `${values.reading_start} ${unit}`]] : []),
          ...(values.start !== today && values.reading_today.trim() ? [[pending ? `Zählerstand am ${longDay(today)}` : 'Zählerstand heute', `${values.reading_today} ${unit}`]] : []),
        ].map(([term, value]) => <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}
      </dl>}
      {outcome && isPreview && <p className="setup-hint">Das ist eine Vorschau. Der Zähler kann trotzdem in deiner echten Parity-App erscheinen.</p>}
      {failure && <p className="form-error" role="alert">{failures[failure]}</p>}
      <Button type="submit" disabled={busy}>{busy ? 'Wird gespeichert …' : outcome ? pending ? 'Noch einmal speichern' : 'Speichern' : step === SUMMARY - 1 ? 'Prognose ansehen' : 'Weiter'}</Button>
    </form>
    <Dialog open={leaving} onOpenChange={setLeaving}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{pending ? 'Später weiterprüfen?' : 'Eingaben verwerfen?'}</DialogTitle>
          <DialogDescription>{pending ? 'Ob dein Zähler gespeichert wurde, ist noch offen. Deine Angaben bleiben in diesem Tab erhalten. Öffne „Zähler hinzufügen“ noch einmal, um es zu prüfen.' : 'Es wurde noch kein Zähler angelegt.'}</DialogDescription>
        </DialogHeader>
        <div className="form-actions setup-actions">
          <Button variant="outline" onClick={() => setLeaving(false)}>{pending ? 'Jetzt prüfen' : 'Weiter einrichten'}</Button>
          <Button onClick={() => router.push('/')}>{pending ? 'Später prüfen' : 'Verwerfen'}</Button>
        </div>
      </DialogContent>
    </Dialog>
  </main>;
}

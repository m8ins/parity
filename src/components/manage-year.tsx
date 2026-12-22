'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useImperativeHandle, useRef, useState, type RefObject } from 'react';
import { saveYear, writeFailure, yearErrors, yearTarget, yearValues, type WriteFailure, type YearValues } from '@/lib/billing-year';
import type { LeaveGuard } from '@/lib/meter-view';
import { failures, isNewestPeriod, startYearHref } from '@/lib/settle-year';
import { createClient } from '@/lib/supabase/client';
import type { Contract, ValueEntry } from '@/lib/types';
import { FlowField } from './flow-field';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog';
import { SegmentedControl } from './ui/segmented-control';
import { useUnloadGuard } from './use-unload-guard';

const fields = ['start', 'lastDay', 'provider', 'usage', 'amount', 'date'] as const;

/** Corrects a billing year. Mounted only while the dialog is open. */
function ManageYear({ period, contracts, entries, today, leaveGuard, onDone, onLeave }: {
  period: Contract; contracts: Contract[]; entries: ValueEntry[]; today: string; leaveGuard: RefObject<LeaveGuard | null>;
  /** Closes the dialog and loads what is stored. */ onDone: (saved?: Contract) => void; /** Closes the dialog without saving. */ onLeave: () => void;
}) {
  // Newer data from behind the dialog must not touch what is typed.
  const [stored] = useState(period);
  const [values, setValues] = useState(() => yearValues(period));
  const [errors, setErrors] = useState<ReturnType<typeof yearErrors>>({});
  const [failure, setFailure] = useState<WriteFailure | null>(null);
  const [busy, setBusy] = useState(false);
  // Where the question about unsaved input was asked from, to go on there.
  const [asking, setAsking] = useState<'close' | 'start' | null>(null);
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);
  const inFlight = useRef(false);
  const pending = failure === 'uncertain', locked = busy || pending;
  // One contract can run over several years, so its provider changes for all of them.
  const shared = contracts.some(other => other.id !== stored.id && other.supply_id !== undefined && other.supply_id === stored.supply_id);
  const settled = stored.settlement_amount != null;
  const target = yearTarget(stored, values), dirty = Object.keys(target).length > 0;

  useUnloadGuard(dirty || busy);
  useImperativeHandle(leaveGuard, () => () => {
    if (busy) return false;
    if (dirty) setAsking('close');
    return !dirty;
  }, [busy, dirty]);
  useEffect(() => { if (asking) heading.current?.focus(); }, [asking]);

  const change = (key: keyof YearValues, value: string) => { setValues(previous => ({ ...previous, [key]: value })); setErrors(previous => ({ ...previous, [key]: undefined })); setFailure(null); };
  const field = (key: typeof fields[number], label: string, props: Partial<React.ComponentProps<typeof FlowField>> = {}) =>
    <FlowField id={`year-${key}`} label={label} value={values[key]} readOnly={locked} error={errors[key]} onChange={event => change(key, event.target.value)} {...props} />;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    if (!dirty) { onLeave(); return; }
    const problems = yearErrors(stored, contracts, entries, values, today);
    setErrors(problems);
    const first = fields.find(key => problems[key]);
    if (first) { document.getElementById(`year-${first}`)?.focus(); return; }
    inFlight.current = true; setBusy(true); setFailure(null);
    try {
      onDone(await saveYear(createClient(), stored, target));
    } catch (error) { setFailure(writeFailure(error)); }
    finally { inFlight.current = false; setBusy(false); }
  }

  return <>
    {asking ? <>
      <DialogHeader>
        <DialogTitle ref={heading} tabIndex={-1}>{pending ? 'Ohne Bestätigung schließen?' : 'Eingaben verwerfen?'}</DialogTitle>
        <DialogDescription>{pending ? 'Ob deine Änderungen gespeichert wurden, ist noch offen.' : 'Deine Änderungen sind noch nicht gespeichert.'}</DialogDescription>
      </DialogHeader>
      <div className="form-actions setup-actions">
        <Button variant="outline" onClick={() => setAsking(null)}>Weiter bearbeiten</Button>
        <Button onClick={() => { if (asking === 'start') router.push(startYearHref(stored)); else if (pending && navigator.onLine) onDone(); else onLeave(); }}>{pending ? 'Schließen' : 'Verwerfen'}</Button>
      </div>
    </> : <>
      <DialogHeader>
        <DialogTitle>Abrechnungsjahr</DialogTitle>
        {isNewestPeriod(stored, contracts) && <Link className="text-action" href={startYearHref(stored)} onClick={event => { if (busy || dirty) event.preventDefault(); if (!busy && dirty) setAsking('start'); }}>Neues Jahr oder neuer Anbieter</Link>}
      </DialogHeader>
      <form className="setup-fields" onSubmit={submit} noValidate aria-busy={busy}>
        <div className="rate-fields">
          {field('start', 'Beginn', { type: 'date', max: '9999-12-31' })}
          {field('lastDay', 'Letzter Tag', { type: 'date', min: values.start, max: '9999-12-31', hint: values.lastDay || settled ? undefined : 'Noch offen' })}
        </div>
        {field('provider', 'Anbieter', { hint: shared ? 'Gilt für den ganzen Vertrag, auch in anderen Jahren.' : undefined })}
        {field('usage', 'Jahresverbrauch laut Abrechnung', { unit: 'kWh' })}
        {settled && <>
          <div className="setup-field">
            <span id="year-kind-label">Ergebnis laut Abrechnung</span>
            <SegmentedControl aria-labelledby="year-kind-label" value={values.kind} onValueChange={kind => change('kind', kind)} disabled={locked}
              options={[{ value: 'due', label: 'Nachzahlung' }, { value: 'refund', label: 'Erstattung' }]} />
          </div>
          <div className="rate-fields">
            {field('amount', 'Betrag', { unit: '€' })}
            {field('date', 'Abgerechnet am', { type: 'date', max: today })}
          </div>
        </>}
        {failure && <p className="form-error" role="alert">{failures[failure]}</p>}
        <Button type="submit" disabled={busy}>{busy ? 'Wird gespeichert …' : pending ? 'Noch einmal speichern' : 'Speichern'}</Button>
      </form>
    </>}
  </>;
}

export function ManageYearDialog({ open, onOpenChange, ...content }: React.ComponentProps<typeof ManageYear> & { open: boolean; onOpenChange: (open: boolean) => void }) {
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogTrigger className="text-action">Abrechnungsjahr verwalten</DialogTrigger>
    {/* Radix would start in the first date, where any key changes the year. */}
    <DialogContent aria-describedby={undefined} onOpenAutoFocus={event => { event.preventDefault(); (event.currentTarget as HTMLElement).focus(); }}><ManageYear {...content} /></DialogContent>
  </Dialog>;
}

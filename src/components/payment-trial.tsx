'use client';

import { useEffect, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { changeDraft, changeStorageKey, sendChange, type ChangeDraft } from '@/lib/condition-request';
import { changePayload, inPeriod } from '@/lib/conditions';
import { euro, longDay, price } from '@/lib/outcome';
import type { PaymentPlan } from '@/lib/payment-plan';
import { createClient } from '@/lib/supabase/client';
import type { Contract, Meter, ValueEntry } from '@/lib/types';
import { Button } from './ui/button';
import { useUnloadGuard } from './use-unload-guard';

const problems = {
  rejected: 'Der Abschlag wurde nicht eingetragen, weil sich die Daten geändert haben. Lade die Seite neu und versuche es noch einmal.',
  uncertain: 'Noch nicht bestätigt. Prüfe deine Verbindung, „Speicherung prüfen“ sendet denselben Auftrag noch einmal.',
  blocked: 'Eine frühere Änderung ist noch nicht bestätigt. Prüfe sie zuerst unter „Preise und Abschlag“.',
  storage: 'Dein Browser erlaubt keinen Sitzungsspeicher. Ohne ihn wird nichts eingetragen.',
};

/** Tries out another Abschlag. The real change happens at the provider; recording
 * it here is a separate, confirmed step. */
export function PaymentTrial({ meter, contract, entries, plan, amount, onAmount, onReload }: {
  meter: Meter; contract: Contract; entries: ValueEntry[]; plan: PaymentPlan;
  amount: number; onAmount: (amount: number | null) => void; onReload: () => Promise<unknown>;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<keyof typeof problems | null>(null);
  const [saved, setSaved] = useState('');
  const draft = useRef<ChangeDraft | null>(null);
  const inFlight = useRef(false);
  const confirm = useRef<HTMLButtonElement>(null);
  const recorded = plan.recorded;
  const changed = amount !== recorded;
  const target = changed ? amount : plan.recommended;
  // From the stored entries: one that changes nothing today still ends a different Abschlag.
  const later = target === null ? [] : entries.filter(entry => entry.kind === 'payment' && entry.valid_from > plan.changeFrom
    && inPeriod(contract, entry.valid_from) && entry.values.abschlag !== target).map(entry => longDay(entry.valid_from));
  const uncertain = problem === 'uncertain';
  const locked = busy || uncertain;
  useEffect(() => { if (asking) confirm.current?.focus(); }, [asking]);
  useUnloadGuard(locked);

  const attempt = (next: number) => { onAmount(Math.max(0, next)); setAsking(false); setProblem(null); setSaved(''); };
  async function record() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setProblem(null);
    draft.current ??= changeDraft(changePayload(contract, entries, 'payment', plan.changeFrom, { abschlag: amount }));
    const result = await sendChange(createClient(), changeStorageKey(meter.user_id, contract.id), draft.current);
    if (result.status === 'saved') await onReload();
    inFlight.current = false; setBusy(false);
    // An unconfirmed request keeps its id until its outcome is known.
    const open = result.status === 'uncertain' || (uncertain && result.status !== 'saved' && result.status !== 'rejected');
    if (!open) draft.current = null;
    if (result.status !== 'saved') { setProblem(open ? 'uncertain' : result.status); return; }
    setAsking(false); setSaved(`${price(amount)} ab ${longDay(plan.changeFrom)} eingetragen.`);
    onAmount(null);
  }

  return <section className="payment-trial" aria-label="Abschlag">
    <div className="payment-row">
      <div><h2 className="section-title">Abschlag</h2>
        <p>{plan.upcoming === null ? `aktuell ${price(plan.current)}` : `${price(plan.upcoming)} ab ${longDay(plan.changeFrom)}`}</p></div>
      <div className="payment-stepper" role="group" aria-label="Anderen Abschlag ausprobieren">
        <Button variant="outline" size="icon" aria-label="Mit weniger ausprobieren" disabled={locked || amount <= 0} onClick={() => attempt(Math.ceil(amount) - 1)}><Minus aria-hidden="true" /></Button>
        <output aria-live="polite">{price(amount)}</output>
        <Button variant="outline" size="icon" aria-label="Mit mehr ausprobieren" disabled={locked} onClick={() => attempt(Math.floor(amount) + 1)}><Plus aria-hidden="true" /></Button>
      </div>
    </div>
    {asking ? <div className="payment-row">
      <p className="text-foreground">{price(amount)} ab {longDay(plan.changeFrom)} eintragen?</p>
      <div className="payment-actions">
        {!uncertain && <button type="button" className="text-action" disabled={busy} onClick={() => { setAsking(false); setProblem(null); }}>Abbrechen</button>}
        <Button ref={confirm} variant="outline" disabled={busy} onClick={record}>{busy ? 'Wird eingetragen …' : uncertain ? 'Speicherung prüfen' : 'Eintragen'}</Button>
      </div>
    </div> : changed ? <div className="payment-actions">
      <button type="button" className="text-action" onClick={() => { onAmount(null); setProblem(null); }}>Zurücksetzen</button>
      <button type="button" className="text-action text-action-quiet" onClick={() => setAsking(true)}>Beim Anbieter geändert</button>
    </div> : plan.recommended !== null && plan.recommended !== recorded && <div>
      <button type="button" className="text-action" onClick={() => attempt(plan.recommended!)}>{euro(plan.recommended)} gleicht aus</button>
    </div>}
    {later.length > 0 && <p className="meter-hint">Ab {later.join(' und ')} ist schon ein anderer Abschlag eingetragen. {price(target!)} gleichen nur aus, wenn du ihn dort auch änderst.</p>}
    {problem && <p className="form-error" role="alert">{problems[problem]}</p>}
    <p role="status" className={saved ? 'form-success' : 'sr-only'}>{saved}</p>
  </section>;
}

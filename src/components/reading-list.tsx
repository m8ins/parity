'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { checkReading } from '@/lib/reading-check';
import { discardReadingDraft, loadReadingDraft, sendReading, type ReadingDraft } from '@/lib/reading-request';
import { formatReading, latestReading, localToday, readingSchema } from '@/lib/readings';
import { createClient } from '@/lib/supabase/client';
import type { Meter, MeterData } from '@/lib/types';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from './ui/accordion';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';
import { Input } from './ui/input';

interface Row { value: string; accepted: boolean; saved: string | null; failure: 'rejected' | 'uncertain' | 'storage' | 'unreadable' | null }
const emptyRow: Row = { value: '', accepted: false, saved: null, failure: null };
const failures = {
  rejected: 'Dieser Stand wurde abgelehnt. Prüfe ihn und speichere noch einmal.',
  uncertain: 'Noch nicht bestätigt. Beim nächsten Speichern wird derselbe Stand sicher noch einmal gesendet.',
  storage: 'Dein Browser erlaubt keinen Sitzungsspeicher. Ohne ihn wird nichts gesendet.',
  unreadable: 'Ein früherer Speicherversuch ist nicht lesbar. Schließe den Tab und öffne Parity neu.',
};

/** All meters in one list: open one, type, next one, save once. Every reading is
 * its own protected request, so one failure never blocks or repeats another. */
export function ReadingList({ userId, meters, data, initialMeterId }: {
  userId: string; meters: Meter[]; data: Record<string, MeterData>; initialMeterId?: string;
}) {
  const router = useRouter();
  const [date, setDate] = useState(localToday);
  const [open, setOpen] = useState(meters.some(meter => meter.id === initialMeterId) ? initialMeterId! : meters[0]?.id ?? '');
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [leaving, setLeaving] = useState(false);
  const drafts = useRef(new Map<string, ReadingDraft>());
  const inFlight = useRef(false);
  const inputs = useRef(new Map<string, HTMLInputElement>());

  // Session storage exists only in the browser: restore unconfirmed requests after mounting.
  useEffect(() => {
    const restored: Record<string, Row> = {};
    for (const meter of meters) {
      try {
        const draft = loadReadingDraft(userId, meter.id);
        if (!draft) continue;
        drafts.current.set(meter.id, draft);
        restored[meter.id] = { ...emptyRow, value: draft.displayValue, accepted: true, failure: 'uncertain' };
      } catch { restored[meter.id] = { ...emptyRow, failure: 'unreadable' }; }
    }
    if (Object.keys(restored).length) setRows(restored);
  }, [meters, userId]);

  const validDate = readingSchema.shape.date.safeParse(date);
  const items = useMemo(() => meters.map(meter => {
    const row = rows[meter.id] ?? emptyRow;
    const known = data[meter.id] ?? { contracts: [], ratesByContract: {}, readings: [] };
    const check = checkReading(meter, known, date, row.value);
    const pending = row.failure === 'uncertain';
    const ready = !row.saved && row.failure !== 'unreadable' && (pending || (check.value !== null && (!check.problem || (check.problem.kind === 'confirm' && row.accepted))));
    return { meter, row, check, ready, pending, last: latestReading(known.readings), unit: meter.type === 'gas' ? 'm³' : 'kWh' };
  }), [meters, data, rows, date]);
  const ready = items.filter(item => item.ready);
  const dirty = items.some(({ row }) => !row.saved && row.value.trim() !== '');

  useEffect(() => {
    if (!dirty && !busy) return;
    const protect = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', protect);
    return () => window.removeEventListener('beforeunload', protect);
  }, [dirty, busy]);

  const change = (id: string, patch: Partial<Row>) => setRows(previous => ({ ...previous, [id]: { ...emptyRow, ...previous[id], ...patch } }));

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    if (!validDate.success) { setMessage(validDate.error.issues[0].message); return; }
    const blocked = items.find(item => !item.ready && !item.row.saved && item.row.value.trim() !== '');
    if (blocked || !ready.length) {
      const target = blocked ?? items.find(item => !item.row.saved);
      setMessage(blocked ? `Prüfe zuerst ${blocked.meter.name}.` : 'Trag mindestens einen Stand ein.');
      if (target) { setOpen(target.meter.id); requestAnimationFrame(() => inputs.current.get(target.meter.id)?.focus()); }
      return;
    }
    inFlight.current = true; setBusy(true); setMessage('');
    const client = createClient();
    let failed = '';
    for (const { meter, row, check } of ready) {
      const draft = drafts.current.get(meter.id) ?? { requestId: crypto.randomUUID(), payload: { meter_id: meter.id, date, value: check.value! }, displayValue: row.value };
      const result = await sendReading(client, userId, draft);
      if (result.status === 'saved') {
        drafts.current.delete(meter.id);
        change(meter.id, { saved: row.value, failure: null });
        continue;
      }
      if (result.status === 'uncertain') drafts.current.set(meter.id, draft);
      else {
        drafts.current.delete(meter.id);
        // Rejected on the server: nothing was written, a corrected value is a new request.
        try { discardReadingDraft(userId, meter.id); } catch { /* storage stays unavailable */ }
      }
      change(meter.id, { failure: result.status });
      failed ||= meter.id;
    }
    inFlight.current = false; setBusy(false);
    if (failed) { setOpen(failed); setMessage('Nicht alles wurde gespeichert.'); router.refresh(); return; }
    router.push('/'); router.refresh();
  }

  return <main className="parity-page reading-page">
    <div className="reading-page-head">
      <h1>Ablesen</h1>
      <Link href="/" className="text-action" aria-disabled={busy} onClick={event => { if (busy) event.preventDefault(); else if (dirty) { event.preventDefault(); setLeaving(true); } }}>Abbrechen</Link>
    </div>
    <form className="parity-form" onSubmit={save} noValidate aria-busy={busy}>
      <div className="reading-date">
        <label htmlFor="reading-date">Datum</label>
        <Input id="reading-date" type="date" value={date} max={localToday()} disabled={busy || items.some(item => item.pending)} onChange={event => setDate(event.target.value)}
          aria-invalid={!validDate.success} />
      </div>
      <Accordion type="single" collapsible value={open} onValueChange={setOpen}>
        {items.map(({ meter, row, check, last, unit, pending }) => {
          const attention = Boolean(row.failure) || (check.problem && !row.accepted);
          const isOpen = open === meter.id;
          const state = row.saved ? 'gespeichert' : isOpen ? last ? `zuletzt ${formatReading(last.value)}` : 'erster Stand' : attention ? 'prüfen' : row.value.trim() || 'offen';
          const describedBy = `reading-feedback-${meter.id}`;
          return <AccordionItem key={meter.id} value={meter.id}>
            <AccordionTrigger>
              <span>{meter.name}</span>
              <span className="reading-row-state" data-tone={!isOpen && attention ? 'check' : row.saved || (!isOpen && row.value.trim()) ? 'ok' : undefined}>{state}</span>
            </AccordionTrigger>
            <AccordionContent>
              <div className="reading-figure">
                <input ref={node => { if (node) inputs.current.set(meter.id, node); else inputs.current.delete(meter.id); }}
                  aria-label={`Zählerstand ${meter.name} in ${unit}`} aria-describedby={describedBy} aria-invalid={Boolean(attention)}
                  inputMode="decimal" autoComplete="off" value={row.value} placeholder={last ? formatReading(last.value) : '0'}
                  readOnly={busy || pending || Boolean(row.saved) || row.failure === 'unreadable'}
                  onChange={event => change(meter.id, { value: event.target.value, accepted: false, failure: null })} />
                <span aria-hidden="true">{unit}</span>
              </div>
              <div className="reading-feedback" id={describedBy} aria-live="polite">
                {row.failure ? <p className="reading-warning">{failures[row.failure]}</p>
                  : check.problem && !row.accepted ? <>
                    <p className="reading-warning">{check.problem.text}</p>
                    {check.problem.kind === 'confirm' && <button type="button" className="text-action" onClick={() => change(meter.id, { accepted: true })}>Stimmt so</button>}
                  </> : <><p>{check.usage}</p><p>{check.forecast}</p></>}
              </div>
            </AccordionContent>
          </AccordionItem>;
        })}
      </Accordion>
      {message && <p className="form-error" role="alert">{message}</p>}
      <Button type="submit" disabled={busy}>{busy ? 'Wird gespeichert …' : ready.length === 0 ? 'Speichern' : ready.length === 1 ? '1 Stand speichern' : `${ready.length} Stände speichern`}</Button>
    </form>
    <Dialog open={leaving} onOpenChange={setLeaving}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{items.some(item => item.pending) ? 'Später weiterprüfen?' : 'Eingaben verwerfen?'}</DialogTitle>
          <DialogDescription>{items.some(item => item.pending) ? 'Mindestens ein Stand ist noch nicht bestätigt. Er bleibt in diesem Tab erhalten, bis du ihn prüfst.' : 'Deine Zählerstände sind noch nicht gespeichert.'}</DialogDescription>
        </DialogHeader>
        <div className="form-actions setup-actions">
          <Button variant="outline" onClick={() => setLeaving(false)}>Weiter ablesen</Button>
          <Button onClick={() => router.push('/')}>{items.some(item => item.pending) ? 'Später prüfen' : 'Verwerfen'}</Button>
        </div>
      </DialogContent>
    </Dialog>
  </main>;
}

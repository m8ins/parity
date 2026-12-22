'use client';

import { useImperativeHandle, useRef, useState, type RefObject } from 'react';
import Link from 'next/link';
import { Trash2 } from 'lucide-react';
import { formatDate } from '@/lib/date-utils';
import type { LeaveGuard } from '@/lib/meter-view';
import { formatReading, readingUnit } from '@/lib/readings';
import { createClient } from '@/lib/supabase/client';
import type { Meter, Reading } from '@/lib/types';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog';

const day = (reading: Reading) => formatDate(reading.date, 'de-DE');

/** Mounted only while the dialog is open. Deleting asks in the row itself, never in a second dialog. */
function Readings({ meter, readings, addHref, leaveGuard, onDeleted }: {
  meter: Meter; readings: Reading[]; addHref: string; leaveGuard: RefObject<LeaveGuard | null>; onDeleted: (id: string) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const deleteButtons = useRef(new Map<string, HTMLButtonElement>());
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // A failed deletion has to stay visible, so the dialog waits for the answer.
  useImperativeHandle(leaveGuard, () => () => !busy, [busy]);

  const ask = (id: string) => { setError(''); setAsking(id); };
  const cancel = (id: string) => {
    setAsking(null); setError('');
    requestAnimationFrame(() => deleteButtons.current.get(id)?.focus());
  };
  const remove = async (id: string) => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const { error: failure } = await createClient().from('readings').delete().eq('id', id);
      if (failure) throw failure;
      setAsking(null); onDeleted(id);
      heading.current?.focus();
    } catch { setError('Die Ablesung konnte nicht gelöscht werden. Bitte versuche es erneut.'); }
    finally { setBusy(false); }
  };

  return <>
    <DialogHeader>
      <DialogTitle ref={heading} tabIndex={-1}>Ablesungen</DialogTitle>
      <Link className="text-action" href={addHref}>Ablesung hinzufügen</Link>
    </DialogHeader>
    {readings.length ? <div className="list-dialog-scroll" tabIndex={0} role="region" aria-label="Alle Ablesungen">
      <table>
        <thead className="sr-only"><tr><th scope="col">Datum</th><th scope="col">Zählerstand</th><th scope="col">Aktionen</th></tr></thead>
        <tbody>{readings.map(reading => asking === reading.id ? <tr key={reading.id}>
          <td colSpan={3} className="reading-confirm">
            <p>{day(reading)} mit {formatReading(reading.value)} {readingUnit(meter.type)} löschen?</p>
            {error && <p className="form-error" role="alert">{error}</p>}
            <div>
              <Button autoFocus variant="outline" disabled={busy} onClick={() => cancel(reading.id)}>Abbrechen</Button>
              <Button variant="destructive" disabled={busy} onClick={() => remove(reading.id)}>{busy ? 'Wird gelöscht …' : 'Löschen'}</Button>
            </div>
          </td>
        </tr> : <tr key={reading.id}>
          <th scope="row">{day(reading)}</th>
          <td>{formatReading(reading.value)} {readingUnit(meter.type)}</td>
          <td className="reading-delete"><Button ref={button => { if (button) deleteButtons.current.set(reading.id, button); else deleteButtons.current.delete(reading.id); }}
            variant="ghost" size="icon" disabled={busy} aria-label={`Ablesung vom ${day(reading)} löschen`} onClick={() => ask(reading.id)}><Trash2 aria-hidden="true" /></Button></td>
        </tr>)}</tbody>
      </table>
    </div> : <p>Noch keine Ablesungen.</p>}
  </>;
}

export function ReadingsDialog({ open, onOpenChange, ...content }: React.ComponentProps<typeof Readings> & { open: boolean; onOpenChange: (open: boolean) => void }) {
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogTrigger className="text-action">Alle Ablesungen</DialogTrigger>
    <DialogContent className="list-dialog" aria-describedby={undefined}><Readings {...content} /></DialogContent>
  </Dialog>;
}

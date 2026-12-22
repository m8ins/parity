'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog';

/** Title and "Abbrechen" of a focused flow. Asks before input or an open request is left behind. */
export function FlowHead({ title, back, busy, dirty, pending, stay, discardText, pendingText, onDiscard }: {
  title: string; /** Where leaving leads. */ back: string; busy: boolean; dirty: boolean;
  /** A request is sent but not confirmed. It survives leaving. */ pending: boolean;
  stay: string; discardText: string; pendingText: string;
  /** Clears stored input when someone discards it. */ onDiscard?: () => void;
}) {
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  return <div className="flow-page-head">
    <h1>{title}</h1>
    <Link href={back} className="text-action" aria-disabled={busy} onClick={event => { if (busy) event.preventDefault(); else if (dirty) { event.preventDefault(); setLeaving(true); } }}>Abbrechen</Link>
    <Dialog open={leaving} onOpenChange={setLeaving}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{pending ? 'Später weiterprüfen?' : 'Eingaben verwerfen?'}</DialogTitle>
          <DialogDescription>{pending ? pendingText : discardText}</DialogDescription>
        </DialogHeader>
        <div className="form-actions setup-actions">
          <Button variant="outline" onClick={() => setLeaving(false)}>{stay}</Button>
          <Button onClick={() => { if (!pending) onDiscard?.(); router.push(back); }}>{pending ? 'Später prüfen' : 'Verwerfen'}</Button>
        </div>
      </DialogContent>
    </Dialog>
  </div>;
}

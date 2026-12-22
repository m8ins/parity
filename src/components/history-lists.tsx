'use client';

import { useEffect, useId, useImperativeHandle, useRef, useState, type RefObject } from 'react';
import { activeRate } from '@/lib/calculations';
import { changePayload, conditionFields, conditionNumbers, conditionValues, entryOn, inPeriod, kindNames, laterEntries, valueErrors, type ConditionErrors, type ConditionKey, type ConditionValues } from '@/lib/conditions';
import { changeDraft, changeStorageKey, sendChange, type ChangeDraft } from '@/lib/condition-request';
import { periodIsFinished, shiftDate } from '@/lib/billing-period';
import { formatPeriodLabel } from '@/lib/contracts';
import { formatDate } from '@/lib/date-utils';
import type { LeaveGuard } from '@/lib/meter-view';
import { formatReading } from '@/lib/readings';
import { createClient } from '@/lib/supabase/client';
import type { Conditions, Contract, EntryKind, ValueEntry } from '@/lib/types';
import { FlowField } from './flow-field';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog';
import { SegmentedControl } from './ui/segmented-control';
import { useUnloadGuard } from './use-unload-guard';

const dateLabel = (date: string) => formatDate(date, 'de-DE');
const amount = (value: number | null | undefined, unit: string) => value == null ? 'nicht eingetragen'
  : `${unit.startsWith('€') ? value.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : formatReading(value)} ${unit}`;
const fieldsOf = (kind: EntryKind) => conditionFields.filter(field => field.kind === kind);
interface Revision { id: string; kind: EntryKind; previous: ValueEntry['values'] & { valid_from: string }; created_at: string }

type RateHistoryProps = {
  contract: Contract; rates: Conditions[]; entries: ValueEntry[]; isGas: boolean; userId: string; today: string;
  leaveGuard: RefObject<LeaveGuard | null>; /** Loads what is stored now. False when that failed. */ onReload: () => Promise<boolean>; /** Closes the dialog. */ onLeave: () => void;
};

/** Mounted only while the dialog is open. Editing replaces the list, never opens a second dialog. */
function RateHistory({ contract, rates, entries, isGas, userId, today, leaveGuard, onReload, onLeave }: RateHistoryProps) {
  const finished = periodIsFinished(contract, today);
  const defaultDate = today < contract.period_start ? contract.period_start : finished ? shiftDate(contract.period_end!, -1) : today;
  const [mode, setMode] = useState<'list' | 'add' | 'correct' | 'delete'>('list');
  const [kind, setKind] = useState<EntryKind>('price');
  const [date, setDate] = useState(defaultDate);
  const [values, setValues] = useState<ConditionValues>(() => conditionValues());
  const [baseline, setBaseline] = useState({ date: defaultDate, values: conditionValues() });
  const [errors, setErrors] = useState<ConditionErrors & { date?: string }>({});
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [confirmClose, setConfirmClose] = useState<'list' | 'dialog' | null>(null);
  const [revisions, setRevisions] = useState<Revision[] | 'loading' | 'failed'>([]);
  const request = useRef<ChangeDraft | null>(null);
  const inFlight = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const prefix = useId();
  const storageKey = changeStorageKey(userId, contract.id);
  const editing = mode !== 'list';
  const keys: ConditionKey[] = fieldsOf(kind).map(field => field.key);
  const kinds: EntryKind[] = isGas ? ['price', 'payment', 'factor'] : ['price', 'payment'];
  const edited = kinds.filter(item => fieldsOf(item).some(({ key }) => values[key] !== baseline.values[key]));
  // Typed under another kind. Each kind is saved on its own.
  const waiting = edited.filter(item => item !== kind);
  const changed = edited.includes(kind) || date !== baseline.date;
  const unsaved = editing && (uncertain || (mode !== 'delete' && (changed || waiting.length > 0)));
  // A row without any price only says that they are unknown.
  const listed = entries.filter(entry => Object.values(entry.values).some(value => value !== null));
  const sameDay = entryOn(listed, kind, date);
  const following = laterEntries(listed, date).find(entry => entry.kind === kind);
  const before = listed.filter(entry => entry.kind === kind && entry.valid_from < date).at(-1)?.valid_from ?? sameDay?.fallback;

  useEffect(() => {
    if (!editing) return;
    const frame = requestAnimationFrame(() => heading.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [editing, confirmClose]);
  useUnloadGuard(unsaved || busy);
  useImperativeHandle(leaveGuard, () => () => {
    if (busy) return false;
    if (unsaved) setConfirmClose('dialog');
    return !unsaved;
  }, [busy, unsaved]);

  /** Starts from what applies on that day. */
  function prefill(day: string) {
    const initial = conditionValues(activeRate(rates, day));
    setDate(day); setValues(initial); setBaseline({ date: day, values: initial }); setErrors({});
  }
  function begin(event: React.MouseEvent<HTMLButtonElement>, next: 'add' | 'correct' | 'delete', entry?: ValueEntry) {
    opener.current = event.currentTarget;
    setMode(next); setKind(entry?.kind ?? 'price'); prefill(entry?.valid_from ?? defaultDate);
    setError(''); setSaved(''); setUncertain(false); setConflict(false); setConfirmClose(null); request.current = null;
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (!raw) return;
      const draft = JSON.parse(raw) as ChangeDraft, { payload } = draft;
      if (!draft.requestId || payload.year_id !== contract.id) throw new Error('Ungültiger Entwurf');
      const restored = conditionValues(payload.entry ?? payload.expected ?? undefined);
      request.current = draft; setMode(payload.entry ? 'add' : 'delete'); setKind(payload.kind); setDate(payload.valid_from);
      setValues(restored); setBaseline({ date: payload.valid_from, values: restored }); setUncertain(true);
      setError('Eine frühere Änderung ist noch nicht bestätigt. Prüfe sie zuerst.');
    } catch { setConflict(true); setError('Eine frühere Änderung ist nicht lesbar. Schließe diesen Tab und öffne Parity neu. Es wird nichts gesendet.'); }
  }
  function toList() {
    setMode('list'); setConfirmClose(null);
    // A deleted entry took its button along.
    requestAnimationFrame(() => (opener.current?.isConnected ? opener.current : heading.current)?.focus());
  }
  function changeDate(next: string) {
    setError('');
    if (edited.length || !next) { setDate(next); setErrors(previous => ({ ...previous, date: undefined })); }
    else prefill(next);
  }
  function problems() {
    const found: ConditionErrors & { date?: string } = valueErrors(values, keys);
    if (!date || !inPeriod(contract, date)) found.date = 'Bitte einen Tag im Abrechnungsjahr eingeben.';
    // Both prices may be unknown, but then there is nothing to store.
    if (keys.every(key => !values[key].trim())) found[keys[0]] = 'Bitte eintragen.';
    return found;
  }
  async function save(event?: React.FormEvent) {
    event?.preventDefault();
    if (inFlight.current || conflict) return;
    const repeated = uncertain;
    if (!repeated) {
      if (mode !== 'delete') {
        const found = problems(), first = (['date', ...keys] as const).find(key => found[key]);
        setErrors(found);
        if (first) { requestAnimationFrame(() => document.getElementById(`${prefix}-${first}`)?.focus()); return; }
      }
      const numbers = conditionNumbers(values, isGas);
      request.current = changeDraft(changePayload(contract, entries, kind, date, mode === 'delete' ? null : Object.fromEntries(keys.map(key => [key, numbers[key]]))));
    }
    inFlight.current = true; setBusy(true); setError('');
    const result = await sendChange(createClient(), storageKey, request.current!);
    if (result.status === 'saved') {
      const removed = request.current!.payload.entry === null;
      await onReload();
      inFlight.current = false; setBusy(false); setUncertain(false); setRevisions([]);
      if (waiting.length && !repeated) {
        setBaseline(previous => ({ date, values: { ...previous.values, ...Object.fromEntries(keys.map(key => [key, values[key]])) } }));
        setSaved(`${kindNames[kind]}: gespeichert.`); setKind(waiting[0]); setErrors({});
        return;
      }
      setSaved(removed ? 'Eintrag gelöscht.' : 'Gespeichert.'); toList();
      return;
    }
    inFlight.current = false; setBusy(false);
    // An unconfirmed request keeps its id until its outcome is known.
    const open = result.status === 'uncertain' || (repeated && result.status !== 'rejected');
    setUncertain(open);
    if (open) { setError('Noch nicht bestätigt. „Speicherung prüfen“ sendet denselben Auftrag noch einmal.'); return; }
    if (result.status === 'rejected') setConflict(true);
    setError(result.status === 'storage' ? 'Dein Browser erlaubt keinen Sitzungsspeicher. Ohne ihn wird nichts gesendet.'
      : result.status === 'blocked' ? 'Eine frühere Änderung ist noch nicht bestätigt. Geh zurück und öffne die Bearbeitung noch einmal, um sie zu prüfen.'
        : result.status === 'rejected' && result.code === '40001' ? 'Dieser Eintrag wurde inzwischen geändert. Lade den aktuellen Stand, deine Eingaben bleiben erhalten.'
          : 'Die Änderung wurde abgelehnt. Lade den aktuellen Stand und prüfe deine Eingaben.');
  }
  async function reload() {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true);
    const loaded = await onReload();
    inFlight.current = false; setBusy(false);
    setConflict(!loaded);
    setError(loaded ? 'Aktueller Stand geladen. Prüfe deine Eingaben.' : 'Der aktuelle Stand konnte nicht geladen werden. Versuche es noch einmal.');
  }
  async function loadRevisions() {
    setRevisions('loading');
    try {
      const { data, error: failed } = await createClient().from('split_revisions').select('*').eq('year_id', contract.id).order('created_at', { ascending: false });
      if (failed) throw failed;
      setRevisions(data as Revision[]);
    } catch { setRevisions('failed'); }
  }

  const numbers = (row: ValueEntry['values'] | undefined, fields: readonly typeof conditionFields[number][]) =>
    <dl className="condition-values numeric">{fields.map(({ key, label, unit }) => <div key={key}><dt>{label}</dt><dd>{amount(row?.[key], unit)}</dd></div>)}</dl>;
  const title = confirmClose ? uncertain ? 'Später prüfen?' : 'Eingaben verwerfen?'
    : mode === 'list' ? 'Preise und Abschlag' : mode === 'delete' ? 'Eintrag löschen?' : mode === 'correct' ? `${kindNames[kind]} korrigieren` : 'Ändern';
  const description = confirmClose ? uncertain ? 'Öffne „Ändern“ später noch einmal, um die Speicherung zu prüfen.' : 'Deine Änderung ist noch nicht gespeichert.' : formatPeriodLabel(contract);
  return <>
    <DialogHeader><DialogTitle ref={heading} tabIndex={-1}>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
    {/* Hidden instead of removed: "Abbrechen" returns to the same open entry. */}
    <div className="conditions" hidden={editing}>
      <div className="condition-intro"><h2>{today < contract.period_start ? 'Zum Beginn' : finished ? 'Zum Ende' : 'Aktuell gültig'}</h2>
        {numbers(activeRate(rates, defaultDate), conditionFields.filter(field => isGas || field.kind !== 'factor'))}
        <Button variant="outline" onClick={event => begin(event, 'add')}>Ändern</Button>
        <p role="status" className={saved ? 'form-success' : 'sr-only'}>{!editing && saved}</p>
      </div>
      <details className="understand-section"><summary>Verlauf ({listed.length})</summary>
        {listed.map(entry => <details className="condition-entry" key={`${entry.kind}-${entry.valid_from}`}>
          <summary>{kindNames[entry.kind]} ab {dateLabel(entry.valid_from)}{entry.valid_from > today ? ' · geplant' : ''}</summary>
          {numbers(entry.values, fieldsOf(entry.kind))}
          {inPeriod(contract, entry.valid_from) ? <div className="form-actions"><Button variant="outline" onClick={event => begin(event, 'correct', entry)}>Korrigieren</Button><Button variant="ghost" onClick={event => begin(event, 'delete', entry)}>Löschen</Button></div>
            : <p className="text-sm text-muted-foreground">Liegt außerhalb dieses Abrechnungsjahres.</p>}
        </details>)}
        <details className="condition-entry" onToggle={event => { if (event.currentTarget.open) void loadRevisions(); }}><summary>Frühere Fassungen</summary>
          {revisions === 'loading' ? <p role="status">Wird geladen …</p>
            : revisions === 'failed' ? <><p role="alert" className="form-error">Konnte nicht geladen werden.</p><Button variant="outline" onClick={loadRevisions}>Erneut laden</Button></>
              : revisions.length ? revisions.map(({ id, kind: changedKind, previous, created_at }) => <details key={id}><summary>{kindNames[changedKind]} ab {dateLabel(previous.valid_from)} · geändert am {dateLabel(created_at.slice(0, 10))}</summary>{numbers(previous, fieldsOf(changedKind))}</details>)
                : <p>Noch nichts geändert.</p>}
        </details>
      </details>
    </div>
    {editing && (confirmClose ? <div className="form-actions setup-actions"><Button variant="ghost" onClick={() => setConfirmClose(null)}>Weiter bearbeiten</Button><Button onClick={confirmClose === 'dialog' ? onLeave : toList}>{uncertain ? 'Später prüfen' : 'Verwerfen'}</Button></div>
      : <form noValidate onSubmit={save} className="parity-form" aria-busy={busy}>
        {mode === 'delete' ? <>
          <p>{kindNames[kind]} ab {dateLabel(date)}: {keys.map(key => amount(sameDay?.values[key] ?? conditionNumbers(values, isGas)[key], conditionFields.find(field => field.key === key)!.unit)).join(', ')}</p>
          <p className="text-sm">{before ? `Danach gilt wieder der Eintrag vom ${dateLabel(before)}.` : 'Danach fehlt die Angabe für diese Zeit, und die Prognose kann ausfallen.'}</p>
        </> : <fieldset disabled={busy || uncertain}>
          {mode === 'add' && <SegmentedControl aria-label="Was ändert sich?" value={kind} onValueChange={value => { setKind(value as EntryKind); setErrors({}); setError(''); }}
            options={kinds.map(value => ({ value, label: kindNames[value] }))} />}
          <FlowField id={`${prefix}-date`} label="Gültig ab" type="date" value={date} readOnly={mode === 'correct'} min={contract.period_start} max={contract.period_end ? shiftDate(contract.period_end, -1) : undefined}
            error={errors.date} hint={mode === 'add' && sameDay && !uncertain ? 'Der Eintrag von diesem Tag wird ersetzt.' : undefined} onChange={event => changeDate(event.target.value)} />
          {fieldsOf(kind).map(({ key, label, unit }) => <FlowField key={key} id={`${prefix}-${key}`} label={label} unit={unit} value={values[key]} error={errors[key]}
            onChange={event => { setValues(previous => ({ ...previous, [key]: event.target.value })); setErrors(previous => ({ ...previous, [key]: undefined })); setError(''); }} />)}
          {following && <p className="text-sm">Gilt, bis am {dateLabel(following.valid_from)} die nächste Änderung kommt.</p>}
        </fieldset>}
        {contract.settlement_amount != null && <p className="text-sm">Deine eingetragene Abrechnung ändert sich dadurch nicht.</p>}
        {(saved || waiting.length > 0) && <p role="status" className="text-sm">{[saved, waiting.length > 0 && `${waiting.map(item => kindNames[item]).join(' und ')}: noch nicht gespeichert.`].filter(Boolean).join(' ')}</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="form-actions setup-actions"><Button type="button" variant="ghost" disabled={busy} onClick={() => unsaved ? setConfirmClose('list') : toList()}>{uncertain ? 'Später prüfen' : 'Abbrechen'}</Button>
          {conflict ? <Button type="button" variant="outline" disabled={busy} onClick={reload}>Aktuellen Stand laden</Button>
            : <Button type="submit" disabled={busy || (mode !== 'delete' && !uncertain && !changed)}>{busy ? 'Wird gespeichert …' : uncertain ? 'Speicherung prüfen' : mode === 'delete' ? 'Löschen' : 'Speichern'}</Button>}</div>
      </form>)}
  </>;
}

export function RatesDialog({ open, onOpenChange, contract, ...content }: Omit<RateHistoryProps, 'contract'> & {
  contract: Contract | null; open: boolean; onOpenChange: (open: boolean) => void;
}) {
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogTrigger className="text-action">Preise und Abschlag</DialogTrigger>
    <DialogContent className="condition-dialog">
      {contract ? <RateHistory contract={contract} {...content} />
        : <DialogHeader><DialogTitle>Preise und Abschlag</DialogTitle><DialogDescription>Kein Abrechnungsjahr vorhanden.</DialogDescription></DialogHeader>}
    </DialogContent>
  </Dialog>;
}

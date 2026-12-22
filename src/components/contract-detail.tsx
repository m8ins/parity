'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { inclusiveEnd } from '@/lib/billing-period';
import { PeriodEndDialog } from './PeriodEndDialog';
import { BillingSettlement } from './BillingSettlement';
import { BillingContinuation } from './BillingContinuation';
import { saveYear } from '@/lib/billing-year';
import { formatPeriodLabel, loadMeterData } from '@/lib/contracts';
import { optionalNumber } from '@/lib/conditions';
import { formatDate } from '@/lib/date-utils';
import { Meter, Reading, MeterData } from '@/lib/types';
import { formatReading, localToday, newestFirst } from '@/lib/readings';
import { DeleteMeterDialog } from './DeleteMeterDialog';
import { MeterOverview } from './meter-overview';
import { meterAddress, meterQuery, meterView, type LeaveGuard, type MeterView } from '@/lib/meter-view';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { InlineMeterName } from './InlineMeterName';
import { RouteState } from './RouteState';
import Link from 'next/link';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  ChevronLeft,
  MoreHorizontal,
  Calendar,
  Gauge,
  Building2,
  Pencil,
  Check,
  X,
  HandCoins,
} from 'lucide-react';

export function ContractDetail({
  initialMeter,
  initialData,
  initialContractId,
  asOf,
}: {
  initialMeter: Meter | null;
  initialData: MeterData;
  initialContractId?: string;
  asOf?: string;
}) {
  const router = useRouter();
  const supabase = createClient();
  const locale = 'de-DE';

  const [meter, setMeter] = useState<Meter | null>(initialMeter);
  useEffect(() => setMeter(initialMeter), [initialMeter]);
  const renameButton = useRef<HTMLButtonElement>(null);
  const [contracts, setContracts] = useState(initialData.contracts);
  useEffect(() => setContracts(initialData.contracts), [initialData.contracts]);
  const [endDialogOpen, setEndDialogOpen] = useState(false);
  const endButton = useRef<HTMLButtonElement>(null);
  const [ratesByContract, setRatesByContract] = useState(initialData.ratesByContract);
  useEffect(() => setRatesByContract(initialData.ratesByContract), [initialData.ratesByContract]);
  const [entriesByContract, setEntriesByContract] = useState(initialData.entriesByContract);
  useEffect(() => setEntriesByContract(initialData.entriesByContract), [initialData.entriesByContract]);
  // The address decides, also when the browser returns here from another page.
  const searchParams = useSearchParams();
  const [view, setView] = useState<MeterView>(() => meterView(searchParams.get('view')));
  const page = view === 'manage' ? 'manage' : 'overview';
  const leaveGuard = useRef<LeaveGuard>(null);
  // Whether the entry before this one is the overview. Not kept in history.state: router.refresh() drops foreign keys there.
  const fromOverview = useRef(false);
  const shownPage = useRef(page);
  const viewHeading = useRef<HTMLHeadingElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const nextTask = useRef<'rename' | 'delete' | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  // The other page and the dialogs have their own address, so the browser's back button leaves them.
  useEffect(() => {
    const { href, pathname } = window.location;
    const restore = () => {
      // The browser went to another page; this one is about to disappear.
      if (window.location.pathname !== pathname) return;
      const next = meterView(new URLSearchParams(window.location.search).get('view'));
      if (next === view) return;
      // Unsaved input: put the dialog's address back and let the dialog ask.
      if (leaveGuard.current && !leaveGuard.current()) {
        fromOverview.current = next === 'overview';
        window.history.pushState(null, '', href);
        return;
      }
      // Reached by the browser's buttons, the entry before this one is unknown.
      fromOverview.current = false;
      setView(next);
    };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [view]);
  useEffect(() => {
    if (shownPage.current === page) return;
    shownPage.current = page;
    window.scrollTo?.({ top: 0 });
    (viewHeading.current ?? renameButton.current)?.focus({ preventScroll: true });
  }, [page]);
  const [readings, setReadings] = useState<Reading[]>(() => newestFirst(initialData.readings));

  useEffect(() => setReadings(newestFirst(initialData.readings)), [initialData.readings]);

  // Newest period first; default the view to it.
  const [selectedContractId, setSelectedContractId] = useState(
    initialContractId ?? contracts[0]?.id ?? '',
  );
  useEffect(() => setSelectedContractId(initialContractId ?? initialData.contracts[0]?.id ?? ''), [initialContractId, initialData.contracts]);
  const contract = contracts.find((c) => c.id === selectedContractId) ?? null;
  const rates = contract ? (ratesByContract[contract.id] ?? []) : [];
  const entries = contract ? (entriesByContract[contract.id] ?? []) : [];

  const [actionError, setActionError] = useState('');
  const actionInFlight = useRef(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editPeriodStart, setEditPeriodStart] = useState('');
  const [editProvider, setEditProvider] = useState('');
  const [editUsage, setEditUsage] = useState('');
  const [isRenaming, setIsRenaming] = useState(false);

  const runAction = async (action: () => Promise<void>) => {
    if (actionInFlight.current) return;
    actionInFlight.current = true;
    setActionBusy(true); setActionError('');
    try { await action(); }
    catch (cause) {
      const code = cause && typeof cause === 'object' && 'code' in cause ? cause.code : undefined;
      setActionError(code === 'PGRST202'
        ? 'Die Speicherung ist derzeit nicht verfügbar. Deine Eingaben bleiben erhalten. Bitte versuche es später erneut.'
        : code === '40001' ? 'Der Zeitraum wurde inzwischen geändert. Deine Eingaben bleiben erhalten. Lade den aktuellen Stand in einem weiteren Tab und prüfe deine Änderungen.'
          : 'Die Änderung konnte nicht gespeichert werden. Deine Eingaben bleiben erhalten. Bitte versuche es erneut.');
    }
    finally { actionInFlight.current = false; setActionBusy(false); }
  };
  const address = (next: MeterView, period = selectedContractId) => meterAddress(meter!.id, next, period);
  // Same page, other view. Keeps the path, so the design preview works too.
  const here = (next: MeterView) => `${window.location.pathname}${meterQuery(next, selectedContractId)}`;
  const showView = (next: MeterView) => {
    setActionError(''); setView(next);
    fromOverview.current = view === 'overview';
    window.history.pushState(null, '', here(next));
  };
  // Closing a dialog takes its own step back, so no second overview piles up in the history.
  const leaveDialog = () => {
    // A closing sheet still takes keys until it has slid out; a second step back would leave the meter.
    if (view === 'overview') return;
    setView('overview');
    if (fromOverview.current) window.history.back();
    else window.history.replaceState(null, '', here('overview'));
  };
  const handleSaveDetails = () => runAction(async () => {
    if (!contract) return;
    const usage = optionalNumber(editUsage);
    if (usage !== null && !(usage > 0)) { setActionError('Bitte den Jahresverbrauch als Zahl über 0 eingeben oder leer lassen.'); return; }
    await saveYear(supabase, contract, { starts_on: editPeriodStart || contract.period_start, provider: editProvider.trim() || null, expected_usage: usage });
    await reload();
    setIsEditing(false);
  });
  // A change can reach other years too, such as the provider of a contract that runs on.
  async function reload(): Promise<MeterData | null> {
    try {
      const data = await loadMeterData(supabase, meter!);
      setContracts(data.contracts); setRatesByContract(data.ratesByContract); setEntriesByContract(data.entriesByContract); setReadings(newestFirst(data.readings));
      return data;
    } catch { return null; }
    finally { router.refresh(); }
  }

  if (!meter) return <RouteState />;
  if (selectedContractId && !contract) return <RouteState title="Zeitraum nicht verfügbar" href={`/meter/${meter.id}`} label="Zum aktuellen Zeitraum">Dieser Zeitraum wurde entfernt oder ist für diesen Zähler nicht zugänglich.</RouteState>;

  const settlement = contract?.settlement_amount;
  const hasSettlement = settlement !== null && settlement !== undefined;

  // One contract can run over several years, so its provider changes for all of them.
  const sharedContract = contracts.some(other => contract?.provider && other.id !== contract.id && other.provider?.toLowerCase() === contract.provider.toLowerCase()
    && (other.period_end === contract.period_start || other.period_start === contract.period_end));
  const lastFactor = rates.at(-1)?.umrechnungsfaktor;
  const today = asOf ?? localToday();
  return (
    <main className="parity-page detail-page">
      <header>
        {page === 'overview'
          ? <Link href="/" className="back-link"><ChevronLeft aria-hidden="true" />Übersicht</Link>
          : <button type="button" className="back-link" onClick={() => showView('overview')}><ChevronLeft aria-hidden="true" />{meter.name}</button>}
        {page === 'overview' ? <div className="detail-head">
          <InlineMeterName triggerRef={renameButton} meter={meter} editing={isRenaming} onEditingChange={setIsRenaming} onSaved={saved => { setMeter(saved); router.refresh(); }} />
          {!isRenaming && <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button ref={menuButton} variant="ghost" size="icon" aria-label={`${meter.name} verwalten`}><MoreHorizontal aria-hidden="true" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" onCloseAutoFocus={event => {
              const next = nextTask.current;
              if (!next) return;
              event.preventDefault();
              nextTask.current = null;
              // Let the menu finish focus/pointer cleanup before the next task takes over.
              requestAnimationFrame(() => next === 'rename' ? setIsRenaming(true) : setIsDeleting(true));
            }}>
              <DropdownMenuItem onSelect={() => { nextTask.current = 'rename'; }}>Umbenennen</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => { nextTask.current = 'delete'; }}>Entfernen</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>}
        </div> : <h1 ref={viewHeading} tabIndex={-1}>Abrechnungsjahr</h1>}
        {contract && (contracts.length > 1 ? (
          <Select value={contract.id} onValueChange={id => { setSelectedContractId(id); setIsEditing(false); fromOverview.current = false; router.push(address(page, id), { scroll: false }); }}>
            <SelectTrigger className="period-select" aria-label="Abrechnungszeitraum">
              <SelectValue>{formatPeriodLabel(contract)}</SelectValue>
            </SelectTrigger>
            <SelectContent position="popper" align="start">
              {contracts.map(item => <SelectItem key={item.id} value={item.id}>{formatPeriodLabel(item)}</SelectItem>)}
            </SelectContent>
          </Select>
        ) : <p className="detail-subline">{formatPeriodLabel(contract)}</p>)}
      </header>
      {isDeleting && <DeleteMeterDialog meter={meter} open onOpenChange={setIsDeleting} returnFocus={() => menuButton.current?.focus()}
        onDeleted={() => { router.push('/'); router.refresh(); }} />}

      {page === 'overview' && <MeterOverview key={contract?.id} meter={meter} contract={contract} contracts={contracts} readings={readings} rates={rates} entries={entries} ratesByContract={ratesByContract} today={today}
        view={view} leaveGuard={leaveGuard} onView={showView} onLeave={leaveDialog}
        onReadingDeleted={id => { setReadings(previous => previous.filter(reading => reading.id !== id)); router.refresh(); }}
        onReload={async () => await reload() !== null} />}
      {page === 'manage' && <div>
          <div className="detail-toolbar">
        {contract && <BillingContinuation meter={meter} period={contract} contracts={contracts} rates={rates} entries={entries}
          onSelect={id => { setSelectedContractId(id); setView('overview'); router.replace(address('overview', id), { scroll: false }); }}
          onReload={reload} />}
          </div>
          <Card>
            <CardHeader className="detail-card-header">
              <CardTitle>Zeitraum</CardTitle>
              {!isEditing ? (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Details bearbeiten" disabled={!contract || actionBusy}
                  onClick={() => {
                    setActionError('');
                    setEditPeriodStart(contract?.period_start || '');
                    setEditProvider(contract?.provider || '');
                    setEditUsage(contract?.expected_usage ? formatReading(contract.expected_usage) : '');
                    setIsEditing(true);
                  }}
                >
                  <Pencil className="h-4 w-4" />
                </Button>
              ) : (
                <div className="flex gap-2">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="text-destructive"
                    onClick={() => { setIsEditing(false); setActionError(''); }} disabled={actionBusy} aria-label="Details bearbeiten abbrechen"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="text-foreground"
                    onClick={handleSaveDetails} disabled={actionBusy} aria-label="Details speichern"
                  >
                    <Check className="h-4 w-4" />
                  </Button>
                </div>
              )}
            </CardHeader>
            <CardContent className="space-y-2">
              {actionError && <p className="form-error" role="alert">{actionError}</p>}
              <dl className="period-details">
                <div>
                  <dt>
                    <Building2 className="h-4 w-4" /> Anbieter
                  </dt>
                  <dd>
                    {isEditing ? (
                      <Input
                        aria-label="Anbieter" disabled={actionBusy} value={editProvider}
                        onChange={(e) => setEditProvider(e.target.value)}
                        placeholder="z. B. Vattenfall"
                        className="h-8" aria-describedby={sharedContract ? 'provider-scope' : undefined}
                      />
                    ) : (
                      contract?.provider || (
                        <span className="text-muted-foreground">—</span>
                      )
                    )}
                    {isEditing && sharedContract && <p id="provider-scope" className="text-sm text-muted-foreground">Gilt für den ganzen Vertrag, auch in anderen Jahren. Neuer Anbieter? Leg dafür einen neuen Zeitraum an.</p>}
                  </dd>
                </div>
                {contract && (
                  <div>
                    <dt>
                      <Calendar className="h-4 w-4" /> Beginn
                    </dt>
                    <dd>
                      {isEditing ? (
                        <Input
                          type="date"
                          aria-label="Beginn" disabled={actionBusy} value={editPeriodStart}
                          onChange={(e) => setEditPeriodStart(e.target.value)}
                          className="h-8"
                        />
                      ) : (
                        formatDate(contract.period_start, locale)
                      )}
                    </dd>
                  </div>
                )}
                <div>
                  <dt>Bis einschließlich</dt>
                  <dd>{contract?.period_end ? formatDate(inclusiveEnd(contract), locale) : 'Offen'}
                    {contract && <Button ref={endButton} variant="ghost" size="sm" className="period-end-action" onClick={() => setEndDialogOpen(true)}>{contract.period_end ? 'Ende ändern' : 'Ende festlegen'}</Button>}
                  </dd>
                </div>
                {(isEditing || contract?.expected_usage != null) && <div>
                  <dt><Gauge className="h-4 w-4" /> Jahresverbrauch laut Abrechnung</dt>
                  <dd>{isEditing ? <Input aria-label="Jahresverbrauch in kWh" inputMode="decimal" disabled={actionBusy} value={editUsage} onChange={event => setEditUsage(event.target.value)} placeholder="in kWh" className="h-8" />
                    : `${formatReading(contract!.expected_usage!)} kWh`}</dd>
                </div>}
                <div>
                  <dt>
                    <HandCoins className="h-4 w-4 shrink-0" /> Schlussabrechnung
                  </dt>
                  <dd>
                    {hasSettlement ? (
                      <span
                        className={
                          settlement === 0 ? 'text-foreground' : settlement! > 0 ? 'billing-refund' : 'billing-due'
                        }
                      >
                        {settlement === 0 ? 'Ausgeglichen' : settlement! > 0 ? 'Erstattung' : 'Nachzahlung'}{' '}
                        {Math.abs(settlement!).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €
                        {contract?.settlement_date
                          ? ` (${formatDate(contract.settlement_date, locale)})`
                          : ''}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">
                        noch nicht erfasst
                      </span>
                    )}
                    {contract && <BillingSettlement key={contract.id} meter={meter} period={contract}
                      onEnd={() => setEndDialogOpen(true)} onReload={reload}
                      onSaved={updated => { setContracts(previous => previous.map(item => item.id === updated.id ? updated : item)); router.refresh(); }} />}
                  </dd>
                </div>
                {meter.type === 'gas' && lastFactor != null && (
                  <div>
                    <dt>
                      <Gauge className="h-4 w-4" /> Umrechnungsfaktor
                    </dt>
                    <dd>
                      {lastFactor.toLocaleString('de-DE', { maximumFractionDigits: 20 })} kWh/m³ (zuletzt eingetragen)
                    </dd>
                  </div>
                )}
              </dl>
            </CardContent>
          </Card>
      </div>}

      {contract && <PeriodEndDialog period={contract} open={endDialogOpen} onClose={() => setEndDialogOpen(false)} returnFocus={() => endButton.current?.focus()} onSaved={updated => { setContracts(previous => previous.map(item => item.id === updated.id ? updated : item)); void reload(); }} />}

    </main>
  );
}

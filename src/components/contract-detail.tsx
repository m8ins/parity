'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { inclusiveEnd, shiftDate } from '@/lib/billing-period';
import { PeriodEndDialog } from './PeriodEndDialog';
import { BillingSettlement } from './BillingSettlement';
import { BillingContinuation } from './BillingContinuation';
import { formatDate } from '@/lib/date-utils';
import { Contract, Meter, Reading, MeterData } from '@/lib/types';
import { monthYear } from '@/lib/outcome';
import { localToday } from '@/lib/readings';
import { DeleteMeterDialog } from './DeleteMeterDialog';
import { MeterOverview } from './meter-overview';
import { meterView, type MeterView } from '@/lib/meter-view';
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
  Trash2,
  Calendar,
  Gauge,
  Building2,
  Pencil,
  Check,
  X,
  Plus,
  HandCoins,
} from 'lucide-react';
import { PeriodUnderstanding } from './PeriodUnderstanding';
import { RateHistory } from '@/components/history-lists';
import { ReadingDialog } from '@/components/reading-dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

export function ContractDetail({
  initialMeter,
  initialData,
  initialContractId,
  initialView = 'overview',
  asOf,
}: {
  initialMeter: Meter | null;
  initialData: MeterData;
  initialContractId?: string;
  initialView?: MeterView;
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
  const [view, setView] = useState<MeterView>(initialView);
  const viewHeading = useRef<HTMLHeadingElement>(null);
  const viewChanged = useRef(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const nextTask = useRef<'rename' | 'delete' | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  // Sub views have their own address, so the browser's back button leaves them.
  useEffect(() => {
    const restore = () => { viewChanged.current = true; setView(meterView(new URLSearchParams(window.location.search).get('view'))); };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);
  useEffect(() => {
    if (!viewChanged.current) return;
    viewChanged.current = false;
    window.scrollTo?.({ top: 0 });
    (viewHeading.current ?? renameButton.current)?.focus({ preventScroll: true });
  }, [view]);
  const [readings, setReadings] = useState<Reading[]>(
    [...initialData.readings].sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
    ),
  );

  useEffect(() => setReadings([...initialData.readings].sort((a, b) => b.date.localeCompare(a.date))), [initialData.readings]);

  // Newest period first; default the view to it.
  const [selectedContractId, setSelectedContractId] = useState(
    initialContractId ?? contracts[0]?.id ?? '',
  );
  useEffect(() => setSelectedContractId(initialContractId ?? initialData.contracts[0]?.id ?? ''), [initialContractId, initialData.contracts]);
  const contract = contracts.find((c) => c.id === selectedContractId) ?? null;
  const rates = contract ? (ratesByContract[contract.id] ?? []) : [];

  const [actionError, setActionError] = useState('');
  const [actionErrorTarget, setActionErrorTarget] = useState<'details' | 'readings'>('details');
  const actionInFlight = useRef(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editPeriodStart, setEditPeriodStart] = useState('');
  const [editProvider, setEditProvider] = useState('');
  const [isRenaming, setIsRenaming] = useState(false);

  const runAction = async (target: 'details' | 'readings', action: () => Promise<void>) => {
    if (actionInFlight.current) return;
    actionInFlight.current = true;
    setActionBusy(true); setActionError(''); setActionErrorTarget(target);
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
  const address = (next: MeterView, period = selectedContractId) => {
    const query = new URLSearchParams({ ...(period && { period }), ...(next !== 'overview' && { view: next }) }).toString();
    return `/meter/${meter!.id}${query && `?${query}`}`;
  };
  const showView = (next: MeterView) => {
    viewChanged.current = true;
    setActionError(''); setView(next);
    window.history.pushState(null, '', address(next));
  };
  const handleSaveDetails = () => runAction('details', async () => {
    if (!contract) return;
    const { data, error } = await supabase.rpc('save_billing_period_details', {
      p_period_id: contract.id,
      p_expected: { period_start: contract.period_start, period_end: contract.period_end ?? null, provider: contract.provider ?? null },
      p_start: editPeriodStart || contract.period_start,
      p_provider: editProvider.trim() || null,
    });
    if (error || !data) throw error ?? new Error('Missing confirmed period');
    setContracts(previous => previous.map(period => period.id === contract.id ? data : period));
    setIsEditing(false); router.refresh();
  });
  const handleDeleteReading = (rid: string) => runAction('readings', async () => {
    const { error } = await supabase.from('readings').delete().eq('id', rid);
    if (error) throw error;
    setReadings(readings.filter(reading => reading.id !== rid));
  });

  const handleReadingAdded = (reading: Reading) => {
    setReadings((prev) => {
      const next = [reading, ...prev];
      next.sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
      );
      return next;
    });
    router.refresh();
  };

  if (!meter) return <RouteState />;
  if (selectedContractId && !contract) return <RouteState title="Zeitraum nicht verfügbar" href={`/meter/${meter.id}`} label="Zum aktuellen Zeitraum">Dieser Zeitraum wurde entfernt oder ist für diesen Zähler nicht zugänglich.</RouteState>;

  const settlement = contract?.settlement_amount;
  const hasSettlement = settlement !== null && settlement !== undefined;

  const today = asOf ?? localToday();
  const title = { understand: 'Verbrauch und Berechnung', manage: 'Abrechnungsjahr', rates: 'Preise und Abschlag', readings: 'Ablesungen' };
  const periodLabel = (item: Contract) => item.period_end
    ? `${monthYear(item.period_start)} bis ${monthYear(shiftDate(item.period_end, -1))}` : `seit ${monthYear(item.period_start)}`;
  const subline = (item: Contract) => `${item.provider ? `${item.provider}, ` : ''}${periodLabel(item)}`;

  return (
    <main className="parity-page detail-page">
      <header>
        {view === 'overview'
          ? <Link href="/" className="back-link"><ChevronLeft aria-hidden="true" />Übersicht</Link>
          : <button type="button" className="back-link" onClick={() => showView('overview')}><ChevronLeft aria-hidden="true" />{meter.name}</button>}
        {view === 'overview' ? <div className="detail-head">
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
        </div> : <h1 ref={viewHeading} tabIndex={-1}>{title[view]}</h1>}
        {view !== 'readings' && contract && (contracts.length > 1 ? (
          <Select value={contract.id} onValueChange={id => { setSelectedContractId(id); setIsEditing(false); router.push(address(view, id), { scroll: false }); }}>
            <SelectTrigger className="period-select" aria-label="Abrechnungszeitraum">
              <SelectValue>{subline(contract)}</SelectValue>
            </SelectTrigger>
            <SelectContent position="popper" align="start">
              {contracts.map(item => <SelectItem key={item.id} value={item.id}>{subline(item)}</SelectItem>)}
            </SelectContent>
          </Select>
        ) : <p className="detail-subline">{subline(contract)}</p>)}
      </header>
      {isDeleting && <DeleteMeterDialog meter={meter} open onOpenChange={setIsDeleting} returnFocus={() => menuButton.current?.focus()}
        onDeleted={() => { router.push('/'); router.refresh(); }} />}

      {view === 'overview' && <MeterOverview key={contract?.id} meter={meter} contract={contract} contracts={contracts} readings={readings} rates={rates} today={today}
        onView={showView} onRates={next => { setRatesByContract(previous => ({ ...previous, [contract!.id]: next })); router.refresh(); }} />}
      {view === 'understand' && <PeriodUnderstanding meter={meter} contract={contract} readings={readings} rates={rates} asOf={asOf} />}
      {view === 'manage' && <div>
          <div className="detail-toolbar">
        {contract && <BillingContinuation meter={meter} period={contract} contracts={contracts} rates={rates}
          onSelect={id => { setSelectedContractId(id); setView('overview'); router.replace(address('overview', id), { scroll: false }); }}
          onReload={data => { setContracts(data.contracts); setRatesByContract(data.ratesByContract); }}
          onSaved={result => {
            setContracts(previous => [result.contract, ...previous.filter(item => item.id !== result.contract.id).map(item => item.id === result.previous.id ? result.previous : item)]);
            setRatesByContract(previous => ({ ...previous, [result.contract.id]: result.rates }));
            router.refresh();
          }} />}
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
              {actionErrorTarget === 'details' && actionError && <p className="form-error" role="alert">{actionError}</p>}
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
                        className="h-8"
                      />
                    ) : (
                      contract?.provider || (
                        <span className="text-muted-foreground">—</span>
                      )
                    )}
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
                      onEnd={() => setEndDialogOpen(true)}
                      onSaved={updated => { setContracts(previous => previous.map(item => item.id === updated.id ? updated : item)); router.refresh(); }} />}
                  </dd>
                </div>
                {meter.type === 'gas' && rates.length > 0 && (
                  <div>
                    <dt>
                      <Gauge className="h-4 w-4" /> Umrechnungsfaktor
                    </dt>
                    <dd>
                      {rates[rates.length - 1].umrechnungsfaktor.toLocaleString('de-DE', { maximumFractionDigits: 20 })} kWh/m³ (letzte Konditionen)
                    </dd>
                  </div>
                )}
              </dl>
            </CardContent>
          </Card>
      </div>}

      {view === 'rates' && <div>
              {contract ? (
                <RateHistory key={contract?.id}
                  contract={contract}
                  initialData={rates}
                  isGas={meter.type === 'gas'}
                  userId={meter.user_id}
                  asOf={asOf}
                  onChange={next => setRatesByContract(previous => ({ ...previous, [contract.id]: next }))}
                  onUnderstand={() => {
                    showView('overview');
                  }}
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  Kein Abrechnungszeitraum vorhanden.
                </p>
              )}
      </div>}

      {view === 'readings' && <div>
          <section className="detail-readings" aria-label="Alle Ablesungen">
              <div className="detail-toolbar">
                <ReadingDialog
                  meterId={meter.id} userId={meter.user_id}
              meterName={meter.name}
              meterType={meter.type}
                  lastReadingValue={readings[0]?.value}
                  onSuccess={handleReadingAdded}
                >
                  <Button variant="outline" size="sm">
                    <Plus className="mr-2 h-4 w-4" /> Ablesung hinzufügen
                  </Button>
                </ReadingDialog>
              </div>
              {actionErrorTarget === 'readings' && actionError && <p className="form-error" role="alert">{actionError}</p>}
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Datum</TableHead>
                      <TableHead className="text-right">Zählerstand ({meter.type === 'gas' ? 'm³' : 'kWh'})</TableHead>
                      <TableHead><span className="sr-only">Aktionen</span></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {!readings.length && <TableRow><TableCell colSpan={3}>Noch keine Ablesungen erfasst.</TableCell></TableRow>}
                    {readings.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell>{formatDate(r.date, locale)}</TableCell>
                        <TableCell className="text-right">{r.value.toLocaleString('de-DE', { maximumFractionDigits: 20 })}</TableCell>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => handleDeleteReading(r.id)} disabled={actionBusy} aria-label={`Ablesung vom ${formatDate(r.date, locale)} löschen`}
                          >
                            <Trash2 className="text-muted-foreground" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
          </section>
      </div>}

      {contract && <PeriodEndDialog period={contract} open={endDialogOpen} onClose={() => setEndDialogOpen(false)} returnFocus={() => endButton.current?.focus()} onSaved={updated => setContracts(previous => previous.map(item => item.id === updated.id ? updated : item))} />}

    </main>
  );
}

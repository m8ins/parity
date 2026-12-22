'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { formatPeriodLabel, loadMeterData } from '@/lib/contracts';
import { createClient } from '@/lib/supabase/client';
import type { Contract, Meter, MeterData } from '@/lib/types';
import { localToday, newestFirst } from '@/lib/readings';
import { DeleteMeterDialog } from './DeleteMeterDialog';
import { MeterOverview } from './meter-overview';
import { meterAddress, meterQuery, meterView, type LeaveGuard, type MeterView } from '@/lib/meter-view';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { InlineMeterName } from './InlineMeterName';
import { RouteState } from './RouteState';
import Link from 'next/link';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ChevronLeft, MoreHorizontal } from 'lucide-react';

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

  const [meter, setMeter] = useState<Meter | null>(initialMeter);
  const renameButton = useRef<HTMLButtonElement>(null);
  const [data, setData] = useState(initialData);
  const { contracts, ratesByContract, entriesByContract } = data;
  const readings = useMemo(() => newestFirst(data.readings), [data.readings]);
  // The address decides, also when the browser returns here from another page.
  const searchParams = useSearchParams();
  const [view, setView] = useState<MeterView>(() => meterView(searchParams.get('view')));
  const leaveGuard = useRef<LeaveGuard>(null);
  // Whether the entry before this one is the overview. Not kept in history.state: router.refresh() drops foreign keys there.
  const fromOverview = useRef(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const nextTask = useRef<'rename' | 'delete' | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  // The dialogs have their own address, so the browser's back button closes them.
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
  // Newest period first; default the view to it.
  const [selectedContractId, setSelectedContractId] = useState(
    initialContractId ?? contracts[0]?.id ?? '',
  );
  // A refresh or another year in the address brings new data, which replaces what was changed here.
  const [source, setSource] = useState({ initialMeter, initialData, initialContractId });
  if (source.initialMeter !== initialMeter || source.initialData !== initialData || source.initialContractId !== initialContractId) {
    setSource({ initialMeter, initialData, initialContractId });
    setMeter(initialMeter); setData(initialData);
    setSelectedContractId(initialContractId ?? initialData.contracts[0]?.id ?? '');
  }
  const contract = contracts.find((c) => c.id === selectedContractId) ?? null;
  const rates = contract ? (ratesByContract[contract.id] ?? []) : [];
  const entries = contract ? (entriesByContract[contract.id] ?? []) : [];

  const [isRenaming, setIsRenaming] = useState(false);

  const address = (next: MeterView, period = selectedContractId) => meterAddress(meter!.id, next, period);
  // Same page, other view. Keeps the path, so the design preview works too.
  const here = (next: MeterView) => `${window.location.pathname}${meterQuery(next, selectedContractId)}`;
  const showView = (next: MeterView) => {
    setView(next);
    fromOverview.current = view === 'overview';
    window.history.pushState(null, '', here(next));
  };
  // Closing a dialog takes its own step back, so no second overview piles up in the history.
  const leaveDialog = (then?: () => void) => {
    // A closing sheet still takes keys until it has slid out; a second step back would leave the meter.
    if (view === 'overview') return;
    setView('overview');
    if (fromOverview.current) {
      // Going back takes a moment. A refresh before that would bring the dialog's address back.
      if (then) window.addEventListener('popstate', then, { once: true });
      window.history.back();
    } else { window.history.replaceState(null, '', here('overview')); then?.(); }
  };

  async function reload() {
    try { setData(await loadMeterData(createClient(), meter!)); return true; }
    catch { return false; }
    // The overview and other cached pages show the same data.
    finally { router.refresh(); }
  }
  function periodDone(saved?: Contract) {
    if (saved) setData(previous => ({ ...previous, contracts: previous.contracts.map(item => item.id === saved.id ? saved : item) }));
    // Refreshing also updates other years, such as the provider of a contract that runs on.
    leaveDialog(() => router.refresh());
  }

  if (!meter) return <RouteState />;
  if (selectedContractId && !contract) return <RouteState title="Zeitraum nicht verfügbar" href={`/meter/${meter.id}`} label="Zum aktuellen Zeitraum">Dieser Zeitraum wurde entfernt oder ist für diesen Zähler nicht zugänglich.</RouteState>;

  const today = asOf ?? localToday();
  return (
    <main className="parity-page detail-page">
      <header>
        <Link href="/" className="back-link"><ChevronLeft aria-hidden="true" />Übersicht</Link>
        <div className="detail-head">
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
        </div>
        {contract && (contracts.length > 1 ? (
          <Select value={contract.id} onValueChange={id => { setSelectedContractId(id); fromOverview.current = false; router.push(address('overview', id), { scroll: false }); }}>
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

      <MeterOverview key={contract?.id} meter={meter} contract={contract} contracts={contracts} readings={readings} rates={rates} entries={entries} ratesByContract={ratesByContract} today={today}
        view={view} leaveGuard={leaveGuard} onView={showView} onLeave={() => leaveDialog()} onReload={reload} onPeriodDone={periodDone}
        onReadingDeleted={id => { setData(previous => ({ ...previous, readings: previous.readings.filter(reading => reading.id !== id) })); router.refresh(); }} />
    </main>
  );
}

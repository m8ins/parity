import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ContractDetail } from '../contract-detail';
import { UNDERSTANDING_AS_OF, understandingFixture } from '@/lib/understanding-fixture';
import type { Contract } from '@/lib/types';

const { rpc, refresh, push } = vi.hoisted(() => ({ rpc: vi.fn(), refresh: vi.fn(), push: vi.fn() }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc }) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(window.location.search), useRouter: () => ({ refresh, push }) }));

const fixture = understandingFixture('electricity');
const [running, previous] = fixture.data.contracts;
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const names = () => rpc.mock.calls.map(call => call[0]);
/** Answers like the database: each call returns the changed row. */
function database(period: Contract) {
  let row = period;
  rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === 'save_billing_period_details') row = { ...row, period_start: args.p_start as string, provider: args.p_provider as string };
    if (name === 'set_billing_period_end') row = { ...row, period_end: args.p_end as string };
    if (name === 'save_billing_settlement') row = { ...row, settlement_amount: args.p_amount as number, settlement_date: args.p_date as string };
    return { data: row, error: null };
  });
}
async function open(period: Contract, contracts = [period]) {
  database(period);
  render(<ContractDetail initialMeter={fixture.meter} initialData={{ ...fixture.data, contracts }} initialContractId={period.id} asOf={UNDERSTANDING_AS_OF} />);
  await press('Abrechnungsjahr verwalten');
}
beforeEach(() => { vi.clearAllMocks(); rpc.mockReset(); window.history.pushState(null, '', `/meter/${fixture.meter.id}`); });

describe('correcting a billing year', () => {
  it('saves only what changed, then closes', async () => {
    await open(running);
    expect(screen.queryByLabelText('Betrag')).toBeNull();
    fill('Anbieter', ' Neuer Anbieter ');
    await press('Speichern');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(rpc.mock.calls).toEqual([['save_billing_period_details', {
      p_period_id: running.id, p_start: running.period_start, p_provider: 'Neuer Anbieter',
      p_expected: { period_start: running.period_start, period_end: running.period_end ?? null, provider: running.provider },
    }]]);
    expect(screen.getByText('Neuer Anbieter', { exact: true })).toBeVisible();
    expect(refresh).toHaveBeenCalledOnce();
  });
  it('sends nothing when nothing changed', async () => {
    await open(running); await press('Speichern');
    expect(screen.queryByRole('dialog')).toBeNull(); expect(rpc).not.toHaveBeenCalled();
  });
  it('stores the day after the last one', async () => {
    await open({ ...running, period_end: undefined });
    expect(screen.getByText('Noch offen')).toBeVisible();
    fill('Letzter Tag', '2026-12-31'); await press('Speichern');
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('set_billing_period_end', { p_period_id: running.id, p_expected_start: running.period_start, p_expected_end: null, p_end: '2027-01-01' }));
  });
  it('corrects a stored bill', async () => {
    await open(previous, [running, previous]);
    expect(screen.queryByRole('link', { name: 'Neues Jahr oder neuer Anbieter' })).toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: 'Nachzahlung' }));
    fill('Betrag', '1.234,567'); fill('Abgerechnet am', '2026-02-20'); await press('Speichern');
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('save_billing_settlement', expect.objectContaining({ p_amount: -1234.567, p_date: '2026-02-20', p_expected_amount: previous.settlement_amount })));
    expect(names()).toEqual(['save_billing_settlement']);
  });
  it('names what does not fit and sends nothing', async () => {
    await open(previous, [running, previous]);
    fill('Letzter Tag', running.period_start); await press('Speichern');
    expect(screen.getByText(/Das nächste Jahr beginnt schon am/)).toBeVisible();
    fill('Letzter Tag', ''); fill('Betrag', ''); await press('Speichern');
    expect(screen.getByText('Ein abgerechnetes Jahr braucht einen letzten Tag.')).toBeVisible();
    expect(screen.getByText('Bitte eintragen.')).toBeVisible();
    expect(screen.getByLabelText('Letzter Tag')).toHaveFocus(); expect(rpc).not.toHaveBeenCalled();
  });
  it('does not repeat the part that was stored before a later one was refused', async () => {
    await open(running);
    const answer = rpc.getMockImplementation()!;
    let refuse = true;
    rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'set_billing_period_end' && refuse) { refuse = false; return { data: null, error: { code: '22023' } }; }
      return answer(name, args);
    });
    fill('Anbieter', 'Neu'); fill('Letzter Tag', '2027-01-31'); await press('Speichern');
    expect(await screen.findByRole('alert')).toHaveTextContent('abgelehnt');
    expect(refresh).not.toHaveBeenCalled(); expect(screen.getByLabelText('Letzter Tag')).toHaveValue('2027-01-31');
    await press('Speichern');
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(names()).toEqual(['save_billing_period_details', 'set_billing_period_end', 'set_billing_period_end']);
  });
  it('repeats the same request while the answer is missing', async () => {
    await open(running);
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'lost' } });
    fill('Anbieter', 'Neu'); await press('Speichern');
    expect(await screen.findByRole('alert')).toHaveTextContent('Noch nicht bestätigt');
    expect(screen.getByLabelText('Anbieter')).toHaveAttribute('readonly');
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('heading', { name: 'Ohne Bestätigung schließen?' })).toHaveFocus();
    await press('Weiter bearbeiten'); await press('Noch einmal speichern');
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
  });
  it('loads the stored year when closed without a confirmation', async () => {
    await open(running);
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'lost' } });
    fill('Anbieter', 'Neu'); await press('Speichern'); await screen.findByRole('alert');
    await userEvent.keyboard('{Escape}'); await userEvent.click(screen.getAllByRole('button', { name: 'Schließen' })[0]);
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('sends once and stays open while saving', async () => {
    await open(running);
    let finish!: (value: unknown) => void; rpc.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    fill('Anbieter', 'Neu'); await userEvent.dblClick(screen.getByRole('button', { name: 'Speichern' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Abrechnungsjahr' })).toBeVisible(); expect(rpc).toHaveBeenCalledOnce();
    finish({ data: { ...running, provider: 'Neu' }, error: null });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
  it('asks before unsaved input is lost, also on the way to a new year', async () => {
    await open(running);
    expect(screen.getByRole('link', { name: 'Neues Jahr oder neuer Anbieter' })).toHaveAttribute('href', `/meter/${fixture.meter.id}/abrechnung?period=${running.id}&start=1`);
    fill('Anbieter', 'Neu');
    await userEvent.click(screen.getByRole('link', { name: 'Neues Jahr oder neuer Anbieter' }));
    expect(screen.getByRole('heading', { name: 'Eingaben verwerfen?' })).toBeVisible();
    await press('Weiter bearbeiten'); expect(screen.getByLabelText('Anbieter')).toHaveValue('Neu');
    await userEvent.click(screen.getByRole('link', { name: 'Neues Jahr oder neuer Anbieter' })); await press('Verwerfen');
    expect(push).toHaveBeenCalledWith(`/meter/${fixture.meter.id}/abrechnung?period=${running.id}&start=1`);
    await press('Weiter bearbeiten');
    await userEvent.keyboard('{Escape}'); await press('Verwerfen');
    expect(screen.queryByRole('dialog')).toBeNull(); expect(rpc).not.toHaveBeenCalled();
  });
});

it('permits a condition in the future of an open period', async () => {
  const gas = understandingFixture('gas');
  const period = { ...gas.data.contracts[0], period_start: '2025-11-01', period_end: undefined };
  render(<ContractDetail initialMeter={gas.meter} initialData={{ ...gas.data, contracts: [period] }} asOf="2026-11-16" />);
  expect(screen.getByText(/seit November 2025/)).toBeInTheDocument();
  await press('Preise und Abschlag');
  expect(screen.getByRole('heading', { name: 'Aktuell gültig' })).toBeInTheDocument();
  await press('Konditionen ändern');
  expect(screen.getByLabelText('Gültig ab')).toHaveValue('2026-11-16');
  expect(screen.getByLabelText('Gültig ab')).not.toHaveAttribute('max');
  const input = screen.getByLabelText('Abschlag', { selector: 'input' }); await userEvent.clear(input); await userEvent.type(input, '115');
  await press('Änderung prüfen');
  expect(screen.getByRole('heading', { name: /Neue Konditionen ab/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Neue Konditionen speichern' })).toBeInTheDocument();
  expect(screen.queryByText(/vergangenen oder abgerechneten/)).not.toBeInTheDocument();
});

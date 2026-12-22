import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ContractDetail } from '../contract-detail';
import { UNDERSTANDING_AS_OF, understandingFixture } from '@/lib/understanding-fixture';
import type { Contract } from '@/lib/types';

const { rpc, refresh, push, loadMeterData } = vi.hoisted(() => ({ loadMeterData: vi.fn(), rpc: vi.fn(), refresh: vi.fn(), push: vi.fn() }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc }) }));
vi.mock('@/lib/contracts', async original => ({ ...await original<typeof import('@/lib/contracts')>(), loadMeterData }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(window.location.search), useRouter: () => ({ refresh, push }) }));

const fixture = understandingFixture('electricity');
const [running, previous] = fixture.data.contracts;
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const targets = () => rpc.mock.calls.map(([name, args]) => { expect(name).toBe('save_billing_year'); return args.p_target; });
/** Answers like the database: the changed year. */
function database() {
  rpc.mockImplementation(async (_: string, { p_expected, p_target }: Record<string, object>) => ({ data: { ...p_expected, ...p_target }, error: null }));
}
async function open(period: Contract, contracts = [period]) {
  database();
  render(<ContractDetail initialMeter={fixture.meter} initialData={{ ...fixture.data, contracts }} initialContractId={period.id} asOf={UNDERSTANDING_AS_OF} />);
  await press('Abrechnungsjahr verwalten');
}
beforeEach(() => { vi.clearAllMocks(); rpc.mockReset(); loadMeterData.mockRejectedValue(new Error('offline')); window.history.pushState(null, '', `/meter/${fixture.meter.id}`); });

describe('correcting a billing year', () => {
  it('saves only what changed, then closes', async () => {
    await open(running);
    expect(screen.queryByLabelText('Betrag')).toBeNull();
    fill('Anbieter', ' Neuer Anbieter ');
    await press('Speichern');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(targets()).toEqual([{ provider: 'Neuer Anbieter' }]);
    expect(screen.getByText('Neuer Anbieter', { exact: true })).toBeVisible();
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  });
  it('sends nothing when nothing changed', async () => {
    await open(running); await press('Speichern');
    expect(screen.queryByRole('dialog')).toBeNull(); expect(rpc).not.toHaveBeenCalled();
  });
  it('stores the day after the last one', async () => {
    await open({ ...running, period_end: undefined });
    expect(screen.getByText('Noch offen')).toBeVisible();
    fill('Letzter Tag', '2026-12-31'); await press('Speichern');
    await waitFor(() => expect(targets()).toEqual([{ ends_before: '2027-01-01' }]));
  });
  it('corrects a stored bill', async () => {
    await open(previous, [running, previous]);
    expect(screen.queryByRole('link', { name: 'Neues Jahr oder neuer Anbieter' })).toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: 'Nachzahlung' }));
    fill('Betrag', '1.234,567'); fill('Abgerechnet am', '2026-02-20'); await press('Speichern');
    await waitFor(() => expect(targets()).toEqual([{ settlement_amount: -1234.567, settlement_date: '2026-02-20' }]));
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
  it('keeps everything typed after a refusal', async () => {
    await open(running);
    rpc.mockResolvedValueOnce({ data: null, error: { code: '22023' } });
    fill('Anbieter', 'Neu'); fill('Letzter Tag', '2027-01-31'); await press('Speichern');
    expect(await screen.findByRole('alert')).toHaveTextContent('abgelehnt');
    expect(refresh).not.toHaveBeenCalled(); expect(screen.getByLabelText('Letzter Tag')).toHaveValue('2027-01-31');
    await press('Speichern');
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(targets()).toEqual([{ provider: 'Neu', ends_before: '2027-02-01' }, { provider: 'Neu', ends_before: '2027-02-01' }]);
  });
  it('stores the yearly usage and clears it again', async () => {
    await open({ ...running, expected_usage: 2500 });
    const usage = screen.getByLabelText('Jahresverbrauch laut Abrechnung');
    expect(usage).toHaveValue('2.500');
    fill('Jahresverbrauch laut Abrechnung', '0'); await press('Speichern');
    expect(screen.getByText('Bitte eine Zahl über 0 eingeben oder leer lassen.')).toBeVisible();
    expect(usage).toHaveFocus(); expect(rpc).not.toHaveBeenCalled();
    fill('Jahresverbrauch laut Abrechnung', ''); await press('Speichern');
    await waitFor(() => expect(targets()).toEqual([{ expected_usage: null }]));
  });
  it('says that a running contract changes in every year, then loads all of them', async () => {
    const years = [{ ...running, supply_id: 's' }, { ...previous, supply_id: 's' }];
    await open(years[0], years);
    expect(screen.getByText('Gilt für den ganzen Vertrag, auch in anderen Jahren.')).toBeVisible();
    loadMeterData.mockResolvedValue({ ...fixture.data, contracts: years.map(year => ({ ...year, provider: 'Neu geladen' })) });
    fill('Anbieter', 'Neu'); await press('Speichern');
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Abrechnungszeitraum' })).toHaveTextContent('Neu geladen'));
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
    finish({ data: { starts_on: running.period_start, ends_before: running.period_end, provider: 'Neu' }, error: null });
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
  await press('Ändern');
  await userEvent.click(screen.getByRole('radio', { name: 'Abschlag' }));
  expect(screen.getByLabelText('Gültig ab')).toHaveValue('2026-11-16');
  expect(screen.getByLabelText('Gültig ab')).not.toHaveAttribute('max');
  const input = screen.getByLabelText('Abschlag', { selector: 'input' }); await userEvent.clear(input); await userEvent.type(input, '115');
  rpc.mockResolvedValue({ data: period.id, error: null });
  await press('Speichern');
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('change_year_value', expect.objectContaining({ p_payload: expect.objectContaining({ valid_from: '2026-11-16', entry: { abschlag: 115 } }) })));
});

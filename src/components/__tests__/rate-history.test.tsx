import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RatesDialog } from '../history-lists';
import { ContractDetail } from '../contract-detail';
import { understandingFixture } from '@/lib/understanding-fixture';

const { rpc, from, loadMeterData } = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), loadMeterData: vi.fn() }));
vi.mock('@/lib/contracts', async original => ({ ...await original<typeof import('@/lib/contracts')>(), loadMeterData }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc, from }) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ refresh: vi.fn(), back: vi.fn() }) }));
const onReload = vi.fn(), onLeave = vi.fn();
function show({ scenario = 'electricity', userId = 'u1', carried = false } = {}) {
  const { data } = understandingFixture(scenario), contract = data.contracts[0];
  const entries = data.entriesByContract[contract.id].map(entry => carried && entry.kind === 'price' && entry.valid_from === '2026-01-01' ? { ...entry, valid_from: '2025-01-01' } : entry);
  return render(<RatesDialog open onOpenChange={vi.fn()} leaveGuard={{ current: null }} contract={contract} rates={data.ratesByContract[contract.id]} entries={entries}
    isGas={scenario === 'gas'} userId={userId} onReload={onReload} onLeave={onLeave} today="2026-11-16" />);
}
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const sent = (call = 0) => rpc.mock.calls[call][1].p_payload;
const entry = async (name: string) => {
  await userEvent.click(screen.getByText(/^Verlauf/)); await userEvent.click(screen.getByText(name));
  return within(screen.getByText(name).closest('details')!);
};
beforeEach(() => { sessionStorage.clear(); vi.clearAllMocks(); rpc.mockReset(); rpc.mockResolvedValue({ data: 'year', error: null }); onReload.mockResolvedValue(true); });

describe('prices and payments', () => {
  it('shows what applies now and keeps the history closed', () => {
    show();
    expect(screen.getByRole('heading', { name: 'Aktuell gültig' })).toBeVisible();
    expect(screen.getAllByText('35 ct/kWh')[0]).toBeVisible();
    expect(screen.getByText(/^Verlauf/).closest('details')).not.toHaveAttribute('open');
  });
  it('changes only the payment, from today on', async () => {
    show(); await press('Ändern');
    await userEvent.click(screen.getByRole('radio', { name: 'Abschlag' }));
    expect(screen.queryByLabelText('Arbeitspreis')).toBeNull();
    fill('Abschlag', '125,50'); await press('Speichern');
    expect(rpc).toHaveBeenCalledWith('change_year_value', expect.objectContaining({ p_payload: { year_id: 'period-current', kind: 'payment', valid_from: '2026-11-16', expected: null, entry: { abschlag: 125.5 } } }));
    expect(await screen.findByText('Gespeichert.')).toBeVisible();
    expect(onReload).toHaveBeenCalledOnce(); expect(sessionStorage).toHaveLength(0);
  });
  it('saves prices and payment one after the other and loses neither', async () => {
    show(); await press('Ändern'); fill('Arbeitspreis', '38');
    await userEvent.click(screen.getByRole('radio', { name: 'Abschlag' }));
    expect(screen.getByText('Preise: noch nicht gespeichert.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled();
    fill('Abschlag', '120'); await press('Speichern');
    expect(await screen.findByText('Abschlag: gespeichert.')).toBeVisible();
    expect(screen.getByLabelText('Arbeitspreis')).toHaveValue('38');
    await press('Speichern');
    expect(await screen.findByText('Gespeichert.')).toBeVisible();
    expect([sent(0), sent(1)]).toMatchObject([{ kind: 'payment', entry: { abschlag: 120 } }, { kind: 'price', entry: { arbeitspreis: 38 } }]);
  });
  it('starts from the prices of the chosen day and names the next change', async () => {
    show(); await press('Ändern');
    expect(screen.getByLabelText('Arbeitspreis')).toHaveValue('35');
    fill('Gültig ab', '2026-02-01');
    expect(screen.getByLabelText('Arbeitspreis')).toHaveValue('30');
    expect(screen.getByText(/bis am 1\. Apr\. 2026 die nächste Änderung/)).toBeVisible();
    fill('Arbeitspreis', '31,23456'); fill('Grundpreis', ''); await press('Speichern');
    expect(sent()).toMatchObject({ kind: 'price', valid_from: '2026-02-01', expected: null, entry: { arbeitspreis: 31.23456, grundpreis: null } });
  });
  it('keeps typed values when only the day changes', async () => {
    show(); await press('Ändern'); fill('Arbeitspreis', '32,1'); fill('Gültig ab', '2026-02-01');
    expect(screen.getByLabelText('Arbeitspreis')).toHaveValue('32,1');
  });
  it('says that an entry on the same day is replaced and names the old one to the server', async () => {
    show(); await press('Ändern'); fill('Gültig ab', '2026-04-01'); fill('Arbeitspreis', '0');
    expect(screen.getByLabelText('Gültig ab')).toHaveAccessibleDescription('Der Eintrag von diesem Tag wird ersetzt.');
    await press('Speichern');
    expect(sent()).toMatchObject({ expected: { grundpreis: 10, arbeitspreis: 35 }, entry: { grundpreis: 10, arbeitspreis: 0 } });
  });
  it('names problems at the field and sends nothing', async () => {
    show({ scenario: 'gas' }); await press('Ändern');
    fill('Arbeitspreis', '0,12'); fill('Gültig ab', '2027-01-01'); await press('Speichern');
    expect(screen.getByLabelText('Arbeitspreis')).toHaveAccessibleDescription(/in Cent/);
    expect(screen.getByLabelText('Gültig ab')).toHaveAccessibleDescription(/im Abrechnungsjahr/);
    await userEvent.click(screen.getByRole('radio', { name: 'Umrechnung' }));
    fill('Umrechnungsfaktor', ''); await press('Speichern');
    expect(screen.getByLabelText('Umrechnungsfaktor')).toHaveAccessibleDescription('Bitte eintragen.');
    expect(rpc).not.toHaveBeenCalled();
  });
  it('deletes after saying what applies then', async () => {
    show(); await userEvent.click((await entry('Preise ab 1. Apr. 2026')).getByRole('button', { name: 'Löschen' }));
    expect(screen.getByText(/gilt wieder der Eintrag vom 1\. Jan\. 2026/)).toBeVisible();
    expect(rpc).not.toHaveBeenCalled();
    await press('Löschen');
    expect(sent()).toMatchObject({ kind: 'price', valid_from: '2026-04-01', expected: { grundpreis: 10, arbeitspreis: 35 }, entry: null });
    expect(await screen.findByText('Eintrag gelöscht.')).toBeVisible();
  });
  it('warns when nothing is left for the time after a deletion', async () => {
    show(); await userEvent.click((await entry('Abschlag ab 1. Jan. 2026')).getByRole('button', { name: 'Löschen' }));
    expect(screen.getByText(/fehlt die Angabe für diese Zeit/)).toBeVisible();
  });
  it('shows a price from an earlier year without editing it here', async () => {
    show({ carried: true });
    const price = await entry('Preise ab 1. Jan. 2025');
    expect(price.getByText(/außerhalb dieses Abrechnungsjahres/)).toBeVisible();
    expect(price.queryByRole('button')).toBeNull();
  });
  it('protects typed input, but not an untouched form', async () => {
    show(); await press('Ändern'); await press('Abbrechen');
    expect(screen.getByRole('heading', { name: 'Preise und Abschlag' })).toBeVisible();
    await press('Ändern'); fill('Arbeitspreis', '32,1'); await press('Abbrechen');
    expect(screen.getByRole('heading', { name: 'Eingaben verwerfen?' })).toBeVisible();
    await press('Weiter bearbeiten');
    expect(screen.getByLabelText('Arbeitspreis')).toHaveValue('32,1');
  });
});

describe('uncertain and refused changes', () => {
  it('sends once, then repeats the exact request after a remount', async () => {
    let lose!: (error: Error) => void; rpc.mockImplementationOnce(() => new Promise((_, reject) => { lose = reject; }));
    const first = show(); await press('Ändern'); fill('Arbeitspreis', '31,5');
    await userEvent.dblClick(screen.getByRole('button', { name: 'Speichern' }));
    lose(new Error('lost'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Noch nicht bestätigt');
    expect(rpc).toHaveBeenCalledOnce();
    first.unmount(); show(); await press('Ändern');
    expect(screen.getByLabelText('Arbeitspreis')).toHaveValue('31,5');
    await press('Speicherung prüfen');
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]); expect(sessionStorage).toHaveLength(0);
  });
  it('never resumes a request of another account', async () => {
    rpc.mockRejectedValueOnce(new Error('lost'));
    const first = show(); await press('Ändern'); fill('Arbeitspreis', '31,5'); await press('Speichern');
    first.unmount(); show({ userId: 'u2' }); await press('Ändern');
    expect(screen.getByLabelText('Arbeitspreis')).toHaveValue('35');
  });
  it('sends nothing without session storage', async () => {
    show(); await press('Ändern'); fill('Arbeitspreis', '31,5');
    const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    await press('Speichern'); storage.mockRestore();
    expect(screen.getByRole('alert')).toHaveTextContent('nichts gesendet'); expect(rpc).not.toHaveBeenCalled();
  });
  it('keeps the input after a competing change and loads the current state first', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '40001' } });
    show(); await press('Ändern'); fill('Arbeitspreis', '33,3'); await press('Speichern');
    expect(screen.queryByRole('button', { name: 'Speichern' })).toBeNull();
    await press('Aktuellen Stand laden');
    expect(onReload).toHaveBeenCalledOnce();
    expect(screen.getByLabelText('Arbeitspreis')).toHaveValue('33,3');
    await press('Speichern'); expect(rpc).toHaveBeenCalledTimes(2);
  });
  it('updates the forecast behind the dialog and returns the focus', async () => {
    const { meter, data } = understandingFixture(), id = data.contracts[0].id, rates = data.ratesByContract[id];
    loadMeterData.mockResolvedValue({ ...data, ratesByContract: { ...data.ratesByContract, [id]: [...rates, { ...rates[1], effective_from: '2026-11-16', arbeitspreis: 0 }] } });
    render(<ContractDetail initialMeter={meter} initialData={data} asOf="2026-11-16" />);
    expect(screen.getByRole('heading', { name: /Nachzahlung/ })).toBeVisible();
    await press('Preise und Abschlag'); await press('Ändern'); fill('Arbeitspreis', '0'); await press('Speichern');
    await screen.findByText('Gespeichert.');
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('heading', { name: /Erstattung/ })).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Preise und Abschlag' })).toHaveFocus());
  });
});

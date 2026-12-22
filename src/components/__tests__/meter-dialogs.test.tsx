import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ContractDetail } from '../contract-detail';
import { understandingFixture, UNDERSTANDING_AS_OF } from '@/lib/understanding-fixture';

const { remove, rpc, loadMeterData } = vi.hoisted(() => ({ remove: vi.fn(), rpc: vi.fn(), loadMeterData: vi.fn() }));
vi.mock('@/lib/contracts', async original => ({ ...await original<typeof import('@/lib/contracts')>(), loadMeterData }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc, from: () => ({ delete: () => ({ eq: remove }) }) }) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(window.location.search), useRouter: () => ({ refresh, push: vi.fn() }) }));
// Like Next: a refresh writes its own history state.
const refresh = () => window.history.replaceState({ next: true }, '');

const { meter, data } = understandingFixture('electricity');
const show = () => render(<ContractDetail initialMeter={meter} initialData={data} asOf={UNDERSTANDING_AS_OF} />);
const click = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const view = () => new URLSearchParams(window.location.search).get('view');
const back = () => act(async () => { window.history.back(); await new Promise(resolve => setTimeout(resolve, 50)); });
const dirtyPrices = async () => {
  await click('Preise und Abschlag'); await click('Ändern');
  const input = screen.getByLabelText('Arbeitspreis');
  await userEvent.clear(input); await userEvent.type(input, '32,1');
};
const readingDelete = () => screen.getAllByRole('button', { name: /^Ablesung vom .* löschen$/ });

beforeEach(() => { vi.clearAllMocks(); remove.mockResolvedValue({ error: null }); sessionStorage.clear(); window.history.pushState({ start: true }, '', `/meter/${meter.id}`); });

describe('Modale der Zählerseite', () => {
  it.each([['Alle Ablesungen', 'Ablesungen', 'readings'], ['Preise und Abschlag', 'Preise und Abschlag', 'rates'], ['Monatsverbrauch', 'Monatsverbrauch', 'months']])(
    'opens "%s" over the meter and closes it with the back button', async (button, name, address) => {
      show(); await click(button);
      expect(screen.getByRole('dialog', { name })).toBeVisible();
      expect(view()).toBe(address);
      await back();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(view()).toBeNull();
      await waitFor(() => expect(screen.getByRole('button', { name: button })).toHaveFocus());
    });
  it('leaves no extra history entry when closed with Escape', async () => {
    show(); await click('Alle Ablesungen');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(view()).toBeNull());
    expect(window.history.state).toEqual({ start: true });
  });
  it('returns from "Abrechnungsjahr" to the same billing year', async () => {
    show(); await click('Abrechnungsjahr verwalten');
    expect(view()).toBe('manage');
    expect(screen.getByRole('heading', { name: 'Abrechnungsjahr' })).toHaveFocus();
    await click(meter.name);
    expect(window.location.search).toBe(`?period=${data.contracts[0].id}`);
    expect(screen.getByRole('button', { name: `${meter.name} umbenennen` })).toHaveFocus();
  });
  it('stays on the meter when a dialog reached with the forward button is closed', async () => {
    show(); await click('Alle Ablesungen'); await back();
    await act(async () => { window.history.forward(); await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(screen.getByRole('dialog', { name: 'Ablesungen' })).toBeVisible();
    await click('Schließen');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.pathname).toBe(`/meter/${meter.id}`);
    expect(view()).toBeNull();
  });
  it('opens an old address as a dialog, and closing it stays on the meter', async () => {
    window.history.replaceState(null, '', `/meter/${meter.id}?view=readings`);
    show();
    expect(screen.getByRole('dialog', { name: 'Ablesungen' })).toBeVisible();
    await click('Schließen');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.pathname + window.location.search).toMatch(new RegExp(`^/meter/${meter.id}(\\?period=[^&]+)?$`));
  });
  it.each([['back button', back], ['Escape', () => userEvent.keyboard('{Escape}')], ['Schließen', () => click('Schließen')]])(
    'asks before unsaved prices are lost: %s', async (_, leave) => {
      show(); await dirtyPrices(); await leave();
      expect(screen.getByRole('heading', { name: 'Eingaben verwerfen?' })).toBeVisible();
      expect(view()).toBe('rates');
      await click('Weiter bearbeiten');
      expect(screen.getByLabelText('Arbeitspreis')).toHaveValue('32,1');
      await leave(); await click('Verwerfen');
      expect(screen.queryByRole('dialog')).toBeNull();
      await waitFor(() => expect(view()).toBeNull());
    });
  it('drops a tried payment once the dialog has saved another one', async () => {
    const { contracts: [contract], ratesByContract } = data;
    const saved = [...ratesByContract[contract.id], { ...ratesByContract[contract.id][0], effective_from: UNDERSTANDING_AS_OF, abschlag: 130 }];
    rpc.mockResolvedValue({ data: contract.id, error: null });
    loadMeterData.mockResolvedValue({ ...data, ratesByContract: { ...ratesByContract, [contract.id]: saved } });
    show(); await click('Mit mehr ausprobieren');
    expect(screen.getByText(/^mit /)).toBeVisible();
    await dirtyPrices(); await click('Speichern');
    await screen.findByText('Gespeichert.'); await userEvent.keyboard('{Escape}');
    expect(screen.queryByText(/^mit /)).toBeNull();
    expect(screen.getByText('aktuell 130 €')).toBeVisible();
  });
  it('returns to the prices in the same dialog after "Abbrechen"', async () => {
    show(); await dirtyPrices(); await click('Abbrechen'); await click('Verwerfen');
    expect(screen.getByRole('dialog', { name: 'Preise und Abschlag' })).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Ändern' })).toHaveFocus());
  });
  it('asks in the row before a reading is deleted', async () => {
    show(); await click('Alle Ablesungen');
    const count = readingDelete().length;
    await userEvent.click(readingDelete()[0]);
    expect(remove).not.toHaveBeenCalled();
    await click('Abbrechen');
    await waitFor(() => expect(readingDelete()[0]).toHaveFocus());
    await userEvent.click(readingDelete()[0]); await click('Löschen');
    expect(remove).toHaveBeenCalledOnce();
    expect(readingDelete()).toHaveLength(count - 1);
    expect(screen.getByRole('heading', { name: 'Ablesungen' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(window.history.state).toEqual({ start: true }));
  });
  it('keeps the reading and says so when deleting fails', async () => {
    remove.mockResolvedValue({ error: { message: 'offline' } });
    show(); await click('Alle Ablesungen');
    const count = within(screen.getByRole('dialog')).getAllByRole('row').length;
    await userEvent.click(readingDelete()[0]); await click('Löschen');
    expect(screen.getByRole('alert')).toHaveTextContent('konnte nicht gelöscht werden');
    expect(within(screen.getByRole('dialog')).getAllByRole('row')).toHaveLength(count);
  });
});

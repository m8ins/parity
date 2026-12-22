import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReadingList } from '../reading-list';
import { localToday } from '@/lib/readings';
import { readingFixture } from '@/lib/reading-fixture';

const { rpc, getUser, push, refresh } = vi.hoisted(() => ({ rpc: vi.fn(), getUser: vi.fn(), push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc, auth: { getUser } }) }));
const router = { push, refresh };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const [power, gas] = readingFixture.initialMeters, userId = readingFixture.user.id;
const show = () => render(<ReadingList userId={userId} meters={readingFixture.initialMeters} data={readingFixture.initialData} />);
const field = (name: string) => screen.getByRole('textbox', { name: new RegExp(name) });
const openGas = () => userEvent.click(screen.getByRole('button', { name: /^Gas/ }));
const save = () => userEvent.click(screen.getByRole('button', { name: /speichern/i }));

beforeEach(() => {
  vi.clearAllMocks(); sessionStorage.clear();
  getUser.mockResolvedValue({ data: { user: { id: userId } }, error: null });
  rpc.mockImplementation(async (_name, { p_payload }) => ({ data: { id: 'new', ...p_payload }, error: null }));
});

describe('Ablesen', () => {
  it('speichert mehrere Zähler mit einem Klick als getrennte Aufträge', async () => {
    show();
    await userEvent.type(field('Strom'), '24.500,5');
    expect(screen.getByRole('button', { name: '1 von 2 Ständen speichern' })).toBeVisible();
    expect(screen.getByRole('button', { name: /Gas.*Stand eintragen/ })).toBeVisible();
    await openGas();
    await waitFor(() => expect(field('Gas')).toHaveFocus());
    expect(screen.queryByRole('textbox', { name: /Strom/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Strom.*24.500,5 kWh/ })).toBeVisible();
    await userEvent.type(field('Gas'), '8.500,123');
    await userEvent.click(screen.getByRole('button', { name: 'Alle Stände speichern' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/'));
    expect(rpc.mock.calls.map(([, args]) => [args.p_payload.meter_id, args.p_payload.value])).toEqual([[power.id, 24500.5], [gas.id, 8500.123]]);
    expect(new Set(rpc.mock.calls.map(([, args]) => args.p_request_id)).size).toBe(2);
    expect(sessionStorage).toHaveLength(0);
  });
  it('hält einen kleineren Stand zurück und führt zum betroffenen Zähler', async () => {
    show();
    await userEvent.type(field('Strom'), '24.000');
    expect(screen.getByText('Kleiner als der letzte Stand. Zahlendreher?')).toBeVisible();
    await openGas(); await save();
    expect(screen.getByRole('alert')).toHaveTextContent(`Prüfe zuerst ${power.name}`);
    await waitFor(() => expect(field('Strom')).toHaveFocus());
    expect(rpc).not.toHaveBeenCalled();
    await userEvent.type(field('Strom'), '0');
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('bleibt ohne Verbindung auf der Seite, statt sie neu zu laden', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: { name: 'AuthRetryableFetchError' } });
    show();
    await userEvent.type(field('Strom'), '24.500'); await save();
    expect(await screen.findByRole('alert')).toHaveTextContent('Nicht alles wurde gespeichert.');
    expect(field('Strom')).toHaveValue('24.500');
    await waitFor(() => expect(getUser).toHaveBeenCalledTimes(2));
    expect(refresh).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });
  it('lädt nach abgelaufener Sitzung neu, damit die Anmeldung erscheint', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: { name: 'AuthSessionMissingError' } });
    show();
    await userEvent.type(field('Strom'), '24.500'); await save();
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });
  it('nimmt nach Rückfrage auch den kleineren Stand eines ausgetauschten Zählers', async () => {
    show();
    await userEvent.type(field('Strom'), '12'); await save();
    expect(rpc).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Stimmt so' })); await save();
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(rpc.mock.calls[0][1].p_payload.value).toBe(12);
  });
  it('fragt nach einem Datumswechsel erneut, ob ein auffälliger Stand stimmt', async () => {
    show();
    await userEvent.type(field('Strom'), '12');
    await userEvent.click(screen.getByRole('button', { name: 'Stimmt so' }));
    expect(screen.queryByRole('button', { name: 'Stimmt so' })).toBeNull();
    const yesterday = new Date(Date.parse(localToday()) - 86400000).toISOString().slice(0, 10);
    fireEvent.change(screen.getByLabelText('Datum'), { target: { value: yesterday } });
    expect(screen.getByRole('button', { name: 'Stimmt so' })).toBeVisible();
    await save();
    expect(rpc).not.toHaveBeenCalled();
  });
  it('wiederholt nach verlorener Antwort nur den unbestätigten Stand mit derselben Kennung', async () => {
    rpc.mockImplementationOnce(async () => { throw new Error('offline'); });
    const view = show();
    await userEvent.type(field('Strom'), '24.500'); await openGas(); await userEvent.type(field('Gas'), '8.500'); await save();
    expect(await screen.findByText(/^Noch nicht bestätigt/)).toBeVisible();
    expect(push).not.toHaveBeenCalled();
    expect(within(screen.getByRole('button', { name: /Gas/ })).getByText('gespeichert')).toBeVisible();
    const first = rpc.mock.calls[0]; view.unmount();
    show();
    expect(await screen.findByText(/^Noch nicht bestätigt/)).toBeVisible();
    expect(field('Strom')).toHaveAttribute('readonly');
    await save();
    await waitFor(() => expect(push).toHaveBeenCalledWith('/'));
    expect(rpc).toHaveBeenCalledTimes(3);
    expect(rpc.mock.calls[2]).toEqual(first);
  });
  it('lässt einen abgelehnten Stand korrigieren und sendet ihn als neuen Auftrag', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '22023' } });
    show();
    await userEvent.type(field('Strom'), '24.500'); await save();
    expect(await screen.findByText(/wurde abgelehnt/)).toBeVisible();
    await userEvent.type(field('Strom'), '{Backspace}1'); await save();
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(rpc.mock.calls[1][1].p_request_id).not.toBe(rpc.mock.calls[0][1].p_request_id);
    expect(rpc.mock.calls[1][1].p_payload.value).toBe(24501);
  });
  it('behält nach teilweisem Speichern Stände und Meldungen auch mit frischen Serverdaten', async () => {
    rpc.mockImplementationOnce(async (_name, { p_payload }) => ({ data: { id: 'new', ...p_payload }, error: null })).mockResolvedValueOnce({ data: null, error: { code: '22023' } });
    const view = show();
    await userEvent.type(field('Strom'), '24.500'); await openGas(); await userEvent.type(field('Gas'), '8.500'); await save();
    expect(await screen.findByText(/wurde abgelehnt/)).toBeVisible();
    const data = { ...readingFixture.initialData, [power.id]: { ...readingFixture.initialData[power.id], readings: [{ id: 'new', meter_id: power.id, date: localToday(), value: 24500, created_at: '' }] } };
    view.rerender(<ReadingList userId={userId} meters={[...readingFixture.initialMeters]} data={data} />);
    expect(field('Gas')).toHaveValue('8.500');
    expect(screen.getByText(/wurde abgelehnt/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: /Strom.*gespeichert/ }));
    expect(screen.getByText('Gespeichert')).toBeVisible();
    expect(field('Strom')).toHaveAttribute('aria-invalid', 'false');
  });
  it('nennt das Datum eines unbestätigten Standes und behält seine Kennung, wenn der Speicher ausfällt', async () => {
    rpc.mockRejectedValueOnce(new Error('offline'));
    const view = show();
    fireEvent.change(screen.getByLabelText('Datum'), { target: { value: '2026-12-01' } });
    await userEvent.type(field('Strom'), '24.500'); await save();
    await screen.findByText(/^Noch nicht bestätigt: Stand vom 1\. Dezember/);
    view.unmount(); show();
    expect(await screen.findByText(/^Noch nicht bestätigt: Stand vom 1\. Dezember/)).toBeVisible();
    const broken = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('voll'); });
    await save();
    expect(rpc).toHaveBeenCalledTimes(1);
    broken.mockRestore();
    await save();
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
  });
  it('übernimmt einen abgelehnten Stand von einem anderen Tag nicht unter dem neuen Datum', async () => {
    rpc.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: null, error: { code: '22023' } });
    show();
    fireEvent.change(screen.getByLabelText('Datum'), { target: { value: '2026-12-01' } });
    await userEvent.type(field('Strom'), '24.500'); await save();
    await screen.findByText(/^Noch nicht bestätigt/);
    fireEvent.change(screen.getByLabelText('Datum'), { target: { value: localToday() } });
    await save();
    expect(await screen.findByText(/wurde abgelehnt/)).toBeVisible();
    expect(field('Strom')).toHaveValue('');
  });
  it('führt vom Zähler geöffnet zu dessen Ablesungen zurück', async () => {
    const back = `/meter/${gas.id}?period=p1&view=readings`;
    render(<ReadingList userId={userId} meters={readingFixture.initialMeters} data={readingFixture.initialData} initialMeterId={gas.id} back={back} />);
    expect(screen.getByRole('link', { name: 'Abbrechen' })).toHaveAttribute('href', back);
    await userEvent.type(field('Gas'), '8.500'); await save();
    await waitFor(() => expect(push).toHaveBeenCalledWith(back));
  });
  it('sendet nichts für ein Datum in der Zukunft', async () => {
    show();
    await userEvent.type(field('Strom'), '24.500');
    fireEvent.change(screen.getByLabelText('Datum'), { target: { value: '2999-01-01' } });
    await save();
    expect(screen.getByRole('alert')).toHaveTextContent('nicht in der Zukunft');
    expect(rpc).not.toHaveBeenCalled();
  });
  it('sperrt Eingaben und weitere Aufträge, solange gespeichert wird', async () => {
    rpc.mockReturnValue(new Promise(() => {}));
    show();
    await userEvent.type(field('Strom'), '24.500'); await save();
    fireEvent.submit(field('Strom').closest('form')!);
    await waitFor(() => expect(rpc).toHaveBeenCalledOnce());
    expect(field('Strom')).toHaveAttribute('readonly');
    expect(screen.getByRole('button', { name: 'Wird gespeichert …' })).toBeDisabled();
  });
  it('sendet nach einem Kontowechsel nichts und zeigt fremde Aufträge nicht', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'other' } }, error: null });
    const view = show();
    await userEvent.type(field('Strom'), '24.500'); await save();
    expect(await screen.findByText(/^Noch nicht bestätigt/)).toBeVisible();
    expect(rpc).not.toHaveBeenCalled();
    view.unmount();
    render(<ReadingList userId="other" meters={readingFixture.initialMeters} data={readingFixture.initialData} />);
    expect(field('Strom')).toHaveValue('');
    expect(screen.queryByText(/^Noch nicht bestätigt/)).toBeNull();
  });
  it('fragt vor dem Verwerfen nach', async () => {
    show();
    await userEvent.type(field('Strom'), '24.500');
    await userEvent.click(screen.getByRole('link', { name: 'Abbrechen' }));
    expect(screen.getByRole('dialog', { name: 'Eingaben verwerfen?' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Weiter ablesen' }));
    expect(field('Strom')).toHaveValue('24.500');
  });
});

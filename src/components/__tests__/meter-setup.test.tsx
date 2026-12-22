import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MeterSetup } from '../meter-setup';
import { localToday } from '@/lib/meter-setup';
import { shiftDate } from '@/lib/billing-period';

const signedIn = { data: { user: { id: 'u1' } }, error: null };
const getUser = vi.fn(), rpc = vi.fn(), push = vi.fn(), replace = vi.fn(), refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace, refresh }) }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc, auth: { getUser } }) }));

const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const setups = () => rpc.mock.calls.filter(call => call[0] === 'create_meter');

function toSummary() {
  click('Weiter');
  fill('Arbeitspreis', '34,2'); fill('Grundpreis', '12,50');
  click('Weiter');
  fill('Beginn', shiftDate(localToday(), -200)); fill('Abschlag (optional)', '78');
  fill('Zählerstand zu Beginn', '22.118'); fill('Zählerstand heute', '23.880');
  click('Prognose ansehen');
}

beforeEach(() => {
  sessionStorage.clear(); vi.clearAllMocks();
  window.history.replaceState(null, '');
  vi.stubGlobal('scrollTo', vi.fn());
  getUser.mockResolvedValue(signedIn);
  rpc.mockResolvedValue({ data: 'm1', error: null });
});

describe('MeterSetup', () => {
  it('leads through three steps to the forecast and saves once', async () => {
    render(<MeterSetup userId="u1" />);
    expect(screen.getByText('1 von 3')).toBeVisible();
    toSummary();
    expect(screen.getByText(/^(Nachzahlung|Erstattung|ausgeglichen)$/)).toBeVisible();
    expect(rpc).not.toHaveBeenCalled();
    const form = screen.getByRole('button', { name: 'Speichern' }).closest('form')!;
    fireEvent.submit(form); fireEvent.submit(form);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    // Still on this page until the overview has loaded: another tap must not add a meter.
    fireEvent.submit(form);
    expect(screen.getByRole('button', { name: 'Wird gespeichert …' })).toBeDisabled();
    expect(setups()).toHaveLength(1);
  });
  it('suggests the name by type until someone types their own', async () => {
    render(<MeterSetup userId="u1" />);
    await userEvent.click(screen.getByRole('radio', { name: 'Gas' }));
    expect(screen.getByLabelText('Name')).toHaveValue('Gas');
    fill('Name', 'Heizung');
    await userEvent.click(screen.getByRole('radio', { name: 'Strom' }));
    expect(screen.getByLabelText('Name')).toHaveValue('Heizung');
  });
  it('stays on the step and focuses the first field with a problem', async () => {
    render(<MeterSetup userId="u1" />);
    click('Weiter'); fill('Arbeitspreis', '0,34'); click('Weiter');
    await waitFor(() => expect(screen.getByLabelText('Arbeitspreis')).toHaveFocus());
    expect(screen.getByLabelText('Arbeitspreis')).toHaveAccessibleDescription('Bitte in Cent angeben, nicht in Euro.');
    expect(screen.getByText('2 von 3')).toBeVisible();
  });
  it('goes back one step with the browser and keeps the input', async () => {
    render(<MeterSetup userId="u1" />);
    toSummary();
    act(() => window.history.back());
    expect(await screen.findByLabelText('Zählerstand heute')).toHaveValue('23.880');
    click('Vertrag');
    expect(await screen.findByLabelText('Arbeitspreis')).toHaveValue('34,2');
  });
  it('locks an unconfirmed request, restores it and repeats it unchanged', async () => {
    rpc.mockRejectedValueOnce(new Error('lost'));
    const { unmount } = render(<MeterSetup userId="u1" />);
    toSummary(); click('Speichern');
    expect(await screen.findByRole('alert')).toHaveTextContent('kein zweiter Zähler');
    unmount();
    render(<MeterSetup userId="u1" />);
    expect(screen.queryByRole('button', { name: 'Abrechnungsjahr' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Noch einmal speichern' }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(setups()[1]).toEqual(setups()[0]);
  });
  it('keeps unsent input for after signing in again, editable until it is discarded', async () => {
    getUser.mockResolvedValueOnce({ data: { user: null }, error: new Error('expired') });
    const first = render(<MeterSetup userId="u1" />);
    toSummary(); click('Speichern');
    expect(await screen.findByRole('alert')).toHaveTextContent('Nicht gesendet');
    expect(rpc).not.toHaveBeenCalled();
    first.unmount();
    const second = render(<MeterSetup userId="u1" />);
    click('Abrechnungsjahr');
    expect(await screen.findByLabelText('Zählerstand heute')).toHaveValue('23.880');
    fireEvent.click(screen.getByRole('link', { name: 'Abbrechen' }));
    click('Verwerfen');
    second.unmount();
    render(<MeterSetup userId="u1" />);
    expect(screen.getByText('1 von 3')).toBeVisible();
  });
  it('asks for today\'s reading again when unsent input is restored on a later day', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-21T20:00:00Z') });
    try {
      getUser.mockResolvedValueOnce({ data: { user: null }, error: new Error('expired') });
      const { unmount } = render(<MeterSetup userId="u1" />);
      toSummary(); click('Speichern');
      await screen.findByRole('alert');
      unmount();
      vi.setSystemTime(new Date('2026-12-22T08:00:00Z'));
      render(<MeterSetup userId="u1" />);
      expect(screen.getByLabelText('Zählerstand heute')).toHaveValue('');
      expect(screen.getByLabelText('Zählerstand zu Beginn')).toHaveValue('22.118');
    } finally { vi.useRealTimers(); }
  });
  it('lets rejected input be corrected and sends it as a new request', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '22023' } });
    render(<MeterSetup userId="u1" />);
    toSummary(); click('Speichern');
    expect(await screen.findByRole('alert')).toHaveTextContent('abgelehnt');
    expect(screen.getByRole('button', { name: 'Abrechnungsjahr' })).toBeVisible();
    click('Speichern');
    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(setups()[1][1].p_request_id).not.toBe(setups()[0][1].p_request_id);
  });
  it('saves today\'s reading with the day it is saved on, after a night in an open tab', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-21T20:00:00Z') });
    try {
      render(<MeterSetup userId="u1" />);
      toSummary();
      vi.setSystemTime(new Date('2026-12-22T08:00:00Z'));
      click('Speichern');
      await waitFor(() => expect(setups()[0][1].p_payload.readings.at(-1)).toEqual({ date: '2026-12-22', value: 23880 }));
    } finally { vi.useRealTimers(); }
  });
  it('gets by with a beginning and one reading and says what is missing', async () => {
    render(<MeterSetup userId="u1" />);
    click('Weiter'); click('Weiter');
    fill('Beginn', shiftDate(localToday(), -20)); fill('Zählerstand heute', '23.880');
    click('Prognose ansehen');
    expect(screen.getByText('Noch eine Ablesung fehlt')).toBeVisible();
    click('Speichern');
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(setups()[0][1].p_payload).toMatchObject({ grundpreis: null, arbeitspreis: null, abschlag: null, expected_usage: null, readings: [{ value: 23880 }] });
  });
  it('asks before leaving with input, not without', () => {
    render(<MeterSetup userId="u1" />);
    fill('Name', 'Wohnung');
    fireEvent.click(screen.getByRole('link', { name: 'Abbrechen' }));
    const dialog = screen.getByRole('dialog', { name: 'Eingaben verwerfen?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Verwerfen' }));
    expect(push).toHaveBeenCalledWith('/');
  });
  it('warns before saving in a preview only', () => {
    const { unmount } = render(<MeterSetup userId="u1" isPreview />);
    toSummary();
    expect(screen.getByText(/Das ist eine Vorschau/)).toBeVisible();
    unmount();
    render(<MeterSetup userId="u1" />);
    toSummary();
    expect(screen.queryByText(/Das ist eine Vorschau/)).toBeNull();
  });
});

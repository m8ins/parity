import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ContractCard } from '../contract-card';
import { SettleYear } from '../settle-year';
import { settleStep } from '@/lib/settle-year';
import { UNDERSTANDING_AS_OF, understandingFixture } from '@/lib/understanding-fixture';
import type { Contract } from '@/lib/types';

const getUser = vi.fn(), rpc = vi.fn(), push = vi.fn(), replace = vi.fn(), refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, replace, refresh }) }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc, auth: { getUser } }) }));

const show = (scenario: string, change: (period: Contract) => void = () => {}, startNow = false) => {
  const { meter, data } = understandingFixture(scenario);
  change(data.contracts[0]);
  render(<SettleYear userId="u1" meter={meter} data={data} period={data.contracts[0]} startNow={startNow} asOf={UNDERSTANDING_AS_OF} />);
  return { meter, data, period: data.contracts[0] };
};
const fill = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const calls = (name: string) => rpc.mock.calls.filter(call => call[0] === name).map(call => call[1]);
const names = () => rpc.mock.calls.map(call => call[0]);
async function enterBill() {
  fill('Zählerstand am Ende', '6.690');
  await userEvent.click(screen.getByRole('radio', { name: 'Nachzahlung' }));
  fill('Betrag', '17');
}
/** Answers like the database: each call returns the changed row. */
function database(period: Contract) {
  let row = { starts_on: period.period_start, ends_before: period.period_end ?? null, provider: period.provider, settlement_amount: null, settlement_date: null, expected_usage: null };
  rpc.mockImplementation(async (name: string, args: Record<string, object>) => {
    if (name === 'save_billing_year') row = { ...row, ...args.p_target };
    return { data: name === 'record_reading' ? { id: 'r1' } : name === 'start_billing_year' ? 'next' : row, error: null };
  });
}

beforeEach(() => {
  sessionStorage.clear(); vi.clearAllMocks(); rpc.mockReset();
  vi.stubGlobal('scrollTo', vi.fn());
  getUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
});

describe('entering the bill', () => {
  it('saves reading and result, then leads to the new year and starts it', async () => {
    const { meter, period } = show('ended');
    database(period);
    await enterBill();
    expect(screen.getByText(/Parity kommt damit auf 52 € Nachzahlung/)).toBeVisible();
    expect(screen.getByText(/35 € Unterschied zu Parity/)).toBeVisible();
    await press('Speichern und weiter');
    expect(await screen.findByRole('heading', { name: 'Neues Abrechnungsjahr' })).toHaveFocus();
    expect(names()).toEqual(['record_reading', 'save_billing_year']);
    expect(calls('record_reading')[0].p_payload).toEqual({ meter_id: meter.id, date: '2026-11-01', value: 6690 });
    expect(calls('save_billing_year')[0].p_target).toEqual({ ends_before: '2026-11-01', settlement_amount: -17, settlement_date: UNDERSTANDING_AS_OF });
    await press('117 € gleicht aus');
    expect(screen.getByLabelText('Abschlag ab November')).toHaveValue('117');
    await press('Jahr starten');
    await waitFor(() => expect(replace).toHaveBeenCalledWith(`/meter/${meter.id}`));
    expect(calls('start_billing_year')[0].p_payload).toMatchObject({ year_id: period.id, expected_end: '2026-11-01', starts_on: '2026-11-01', ends_before: '2027-11-01', provider: 'Stadtwerke Beispiel', abschlag: 117, arbeitspreis: 35, grundpreis: 10, umrechnungsfaktor: 1 });
  });
  it('names what is missing and sends nothing', async () => {
    show('ended');
    await press('Speichern und weiter');
    expect(screen.getByText('Bitte den Stand von der Abrechnung eintragen.')).toBeVisible();
    expect(screen.getByText('Bitte Nachzahlung oder Erstattung wählen.')).toBeVisible();
    await waitFor(() => expect(screen.getByLabelText('Zählerstand am Ende')).toHaveFocus());
    expect(rpc).not.toHaveBeenCalled();
  });
  it('asks before it saves a reading below the last one', async () => {
    database(show('ended').period);
    await enterBill(); fill('Zählerstand am Ende', '6.300');
    await press('Speichern und weiter');
    expect(rpc).not.toHaveBeenCalled();
    await press('Stimmt so'); await press('Speichern und weiter');
    await waitFor(() => expect(calls('record_reading')).toHaveLength(1));
  });
  it('asks for the last day when it was never recorded and stores it with the result', async () => {
    database(show('ended-open').period);
    expect(screen.getByLabelText('Abgerechnet bis')).toHaveValue('2026-10-31');
    await enterBill(); await press('Speichern und weiter');
    await screen.findByRole('heading', { name: 'Neues Abrechnungsjahr' });
    expect(names()).toEqual(['record_reading', 'save_billing_year']);
    expect(calls('save_billing_year')[0]).toMatchObject({ p_expected: { ends_before: null }, p_target: { ends_before: '2026-11-01' } });
  });
  it('does not end the year when the browser cannot keep the reading request', async () => {
    database(show('ended-open').period);
    await enterBill();
    const broken = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    await press('Speichern und weiter');
    expect(await screen.findByText(/erlaubt keinen Sitzungsspeicher/)).toBeVisible();
    broken.mockRestore();
    expect(rpc).not.toHaveBeenCalled();
  });
  it('questions a typo in the closing reading of a year without a recorded end', async () => {
    show('ended-open');
    fill('Zählerstand am Ende', '66.900');
    expect(screen.getByText('Viel mehr als üblich. Zahlendreher?')).toBeVisible();
  });
  it('takes a prefilled reading back when the last day changes, but keeps a typed one', () => {
    const { meter, data } = understandingFixture('ended-open');
    data.readings.push({ id: 'evening', meter_id: meter.id, date: '2026-10-31', value: 6690, created_at: '' });
    render(<SettleYear userId="u1" meter={meter} data={data} period={data.contracts[0]} asOf={UNDERSTANDING_AS_OF} />);
    expect(screen.getByLabelText('Zählerstand am Ende')).toHaveValue('6.690');
    fill('Abgerechnet bis', '2026-11-10');
    expect(screen.getByLabelText('Zählerstand am Ende')).toHaveValue('');
    fill('Zählerstand am Ende', '6.790'); fill('Abgerechnet bis', '2026-11-11');
    expect(screen.getByLabelText('Zählerstand am Ende')).toHaveValue('6.790');
  });
  it('keeps the input and does not reload the page while offline', async () => {
    show('ended');
    getUser.mockRejectedValue(new Error('offline'));
    await enterBill(); await press('Speichern und weiter');
    expect(await screen.findByRole('alert')).toHaveTextContent('Nicht gesendet');
    expect(refresh).not.toHaveBeenCalled(); expect(screen.getByLabelText('Betrag')).toHaveValue('17');
  });
  it('repeats the same request while the answer is missing', async () => {
    const { period } = show('ended');
    database(period);
    const answer = rpc.getMockImplementation()!;
    let lost = true;
    rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'save_billing_year' && lost) { lost = false; throw new Error('offline'); }
      return answer(name, args);
    });
    await enterBill(); await press('Speichern und weiter');
    expect(await screen.findByRole('alert')).toHaveTextContent('Noch nicht bestätigt');
    expect(screen.getByLabelText('Betrag')).toHaveAttribute('readonly');
    await press('Noch einmal speichern');
    await screen.findByRole('heading', { name: 'Neues Abrechnungsjahr' });
    const [first, second] = calls('record_reading');
    expect(second).toEqual(first);
    expect(calls('save_billing_year')[1]).toEqual(calls('save_billing_year')[0]);
  });
  it('does not send a saved reading again after the result was refused', async () => {
    const { period } = show('ended');
    database(period);
    const answer = rpc.getMockImplementation()!;
    let refuse = true;
    rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'save_billing_year' && refuse) { refuse = false; return { data: null, error: { code: '22023' } }; }
      return answer(name, args);
    });
    await enterBill(); await press('Speichern und weiter');
    expect(await screen.findByRole('alert')).toHaveTextContent('abgelehnt');
    fill('Betrag', '18'); await press('Speichern und weiter');
    await screen.findByRole('heading', { name: 'Neues Abrechnungsjahr' });
    expect(calls('record_reading')).toHaveLength(1);
    expect(calls('save_billing_year')[1].p_target.settlement_amount).toBe(-18);
  });
  it('leaves an open request from "Ablesen" alone', async () => {
    const { meter } = show('ended');
    const key = `parity:reading:u1:${meter.id}`, open = JSON.stringify({ requestId: 'open', payload: { meter_id: meter.id, date: '2026-11-10', value: 6720 }, displayValue: '6.720' });
    sessionStorage.setItem(key, open);
    await enterBill(); await press('Speichern und weiter');
    expect(screen.getByText(/Speichere ihn zuerst unter „Ablesen“/)).toBeVisible();
    expect(rpc).not.toHaveBeenCalled(); expect(sessionStorage.getItem(key)).toBe(open);
  });
});

describe('starting the new year', () => {
  it('picks up at the second step once the bill is stored', () => {
    show('ended-settled');
    expect(screen.getByText('2 von 2')).toBeVisible();
    expect(screen.getByLabelText('Abschlag ab November')).toHaveValue('110');
    expect(screen.queryByLabelText('Umrechnung')).not.toBeInTheDocument();
  });
  it('asks for the conversion factor of a gas meter and rejects euros for cents', async () => {
    show('gas-ended-settled');
    expect(screen.getByLabelText('Umrechnung')).toHaveValue('10');
    fill('Arbeitspreis', '0,12'); await press('Jahr starten');
    expect(screen.getByText('Bitte in Cent angeben, nicht in Euro.')).toBeVisible();
    expect(rpc).not.toHaveBeenCalled();
  });
  it('starts without a price that is not known yet', async () => {
    show('ended-settled'); rpc.mockResolvedValue({ data: 'next', error: null });
    fill('Arbeitspreis', '');
    expect(screen.getByText('Noch keine Prognose')).toBeVisible();
    await press('Jahr starten');
    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(calls('start_billing_year')[0].p_payload).toMatchObject({ arbeitspreis: null, grundpreis: 10, abschlag: 110 });
  });
  it('keeps the same request until it is confirmed', async () => {
    show('ended-settled');
    rpc.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ data: 'next', error: null });
    await press('Jahr starten');
    expect(await screen.findByRole('alert')).toHaveTextContent('Noch nicht bestätigt');
    await press('Noch einmal speichern');
    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(calls('start_billing_year')[1]).toEqual(calls('start_billing_year')[0]);
  });
});

describe('starting a year before the bill', () => {
  const early = (scenario: string, change?: (period: Contract) => void) => show(scenario, change, true);
  it('follows the ended year directly and leaves its bill open', async () => {
    const { period } = early('ended');
    database(period);
    expect(screen.queryByText('2 von 2')).toBeNull();
    expect(screen.getByLabelText('Beginn')).toHaveValue('2026-11-01');
    await press('Jahr starten');
    await waitFor(() => expect(names()).toEqual(['start_billing_year']));
    expect(calls('start_billing_year')[0].p_payload).toMatchObject({ starts_on: '2026-11-01', ends_before: '2027-11-01' });
  });
  it('changes the provider in the middle of a year and ends the old one', async () => {
    const { period } = early('electricity');
    database(period);
    fill('Beginn', '2026-12-01'); fill('Anbieter', 'Neuer Anbieter'); fill('Arbeitspreis', '28,5');
    expect(screen.getByText('Das bisherige Jahr endet damit am 30. Nov. 2026.')).toBeVisible();
    expect(screen.getByLabelText('Abschlag ab Dezember')).toBeVisible();
    await press('Jahr starten');
    await waitFor(() => expect(rpc).toHaveBeenCalled());
    expect(calls('start_billing_year')[0].p_payload).toMatchObject({ starts_on: '2026-12-01', ends_before: '2027-12-01', provider: 'Neuer Anbieter', arbeitspreis: 28.5 });
  });
  it('refuses a start outside the year it ends', async () => {
    const { period } = early('electricity');
    for (const day of ['', period.period_start, '2030-01-01']) {
      fill('Beginn', day); await press('Jahr starten');
      expect(screen.getByLabelText('Beginn')).toHaveAttribute('aria-invalid', 'true');
    }
    expect(rpc).not.toHaveBeenCalled();
  });
  it('catches a mistyped year while the current one is open', async () => {
    early('electricity', period => { period.period_end = undefined; });
    for (const day of ['2062-12-01', '9999-12-31']) {
      fill('Beginn', day); await press('Jahr starten');
      expect(screen.getByText(/Bitte spätestens den 16. Nov. 2027 eingeben/)).toBeVisible();
    }
    expect(rpc).not.toHaveBeenCalled();
  });
  it('keeps the start of a settled year fixed', () => {
    early('ended-settled');
    expect(screen.queryByLabelText('Beginn')).toBeNull();
    expect(screen.getByLabelText('Anbieter')).toHaveValue('Stadtwerke Beispiel');
  });
});

describe('where it starts', () => {
  const card = (scenario: string) => { const { meter, data } = understandingFixture(scenario); render(<ContractCard meter={meter} meterData={data} asOf={UNDERSTANDING_AS_OF} />); return `/meter/${meter.id}/abrechnung?period=${data.contracts[0].id}`; };
  it('links from the card to the step that is left', () => {
    const href = card('ended');
    expect(screen.getByRole('link', { name: 'Abrechnung eintragen' })).toHaveAttribute('href', href);
  });
  it('offers the new year once the bill is entered', () => {
    const href = card('ended-settled');
    expect(screen.getByRole('link', { name: 'Neues Jahr starten' })).toHaveAttribute('href', href);
  });
  it('has nothing left for a running or an already followed year', () => {
    const { contracts: [running, previous] } = understandingFixture().data;
    expect(settleStep(running, [running, previous], UNDERSTANDING_AS_OF)).toBeNull();
    expect(settleStep(previous, [running, previous], UNDERSTANDING_AS_OF)).toBeNull();
    // An older year without a bill can still be completed, but starts no new year.
    expect(settleStep({ ...previous, settlement_amount: undefined }, [running, previous], UNDERSTANDING_AS_OF)).toBe('result');
  });
});

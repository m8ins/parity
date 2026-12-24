import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ContractDetail } from '../contract-detail';
import { understandingFixture, UNDERSTANDING_AS_OF } from '@/lib/understanding-fixture';

vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), back: vi.fn() }) }));
// jsdom lacks scrolling; keyboard-driven Radix selection scrolls its option.
Element.prototype.scrollIntoView = vi.fn();
const show = (scenario: string, period?: string) => {
  const { meter, data } = understandingFixture(scenario);
  return render(<ContractDetail initialMeter={meter} initialData={data} initialContractId={period} asOf={UNDERSTANDING_AS_OF} />);
};
// Open dialogs have an address; each test starts on the plain meter page.
beforeEach(() => window.history.replaceState(null, '', '/'));
describe('Zählerseite', () => {
  it('shows the expected annual usage and what the forecast is based on', () => {
    show('electricity');
    expect(screen.getByText(/^Jahresverbrauch/)).toHaveTextContent(/^Jahresverbrauch ~etwa 3\.\d{3} kWh$/);
    expect(screen.getByText('Gerechnet mit deinem Verbrauch aus früheren Jahren, angepasst an den aktuellen.')).toBeVisible();
    expect(screen.queryByText('Verbrauch und Berechnung')).toBeNull();
  });
  it('shows a measured year without "~" and without a forecast sentence', () => {
    show('gas', 'period-previous');
    expect(screen.getByText('Jahresverbrauch 10.000 kWh')).toBeVisible();
    expect(screen.queryByText(/^Gerechnet mit/)).toBeNull();
  });
  it('opens usage and costs per month, newest first and across billing years', async () => {
    show('electricity');
    await userEvent.click(screen.getByRole('button', { name: 'Monatsverbrauch' }));
    const dialog = screen.getByRole('dialog', { name: 'Monatsverbrauch' });
    const rows = within(dialog).getAllByRole('row').map(row => row.textContent);
    expect(rows.slice(1, 3)).toEqual(['2026', expect.stringMatching(/^Oktober~etwa \d+ kWh\d+ €$/)]);
    expect(rows).toContain('2025');
    expect(rows.at(-1)).toMatch(/^Januar/);
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Monatsverbrauch' })).toHaveFocus();
  });
  it('keeps usage per month reachable when prices are missing, and hides it without two readings', async () => {
    const missing = show('missing');
    await userEvent.click(screen.getByRole('button', { name: 'Monatsverbrauch' }));
    expect(screen.getAllByText('Preis fehlt').length).toBeGreaterThan(0);
    missing.unmount();
    show('one');
    expect(screen.queryByRole('button', { name: 'Monatsverbrauch' })).toBeNull();
    expect(screen.queryByText(/Jahresverbrauch/)).toBeNull();
  });
  it('offers the months without an annual figure while a gas forecast is too early', () => {
    const { meter, data } = understandingFixture('gas');
    const contract = { ...data.contracts[0], period_start: '2026-04-01', period_end: '2027-04-01' };
    render(<ContractDetail initialMeter={meter} initialData={{ ...data, contracts: [contract], readings: data.readings.filter(r => r.date >= '2026-04-01') }} asOf="2026-11-01" />);
    expect(screen.getByText('Noch zu früh für eine Prognose')).toBeVisible();
    expect(screen.queryByText(/Jahresverbrauch/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Monatsverbrauch' })).toBeVisible();
  });
  it('keeps the current Abschlag in view while the forecast is missing', () => {
    const { meter, data } = understandingFixture('one');
    render(<ContractDetail initialMeter={meter} initialData={data} asOf="2026-11-16" />);
    expect(screen.getByRole('heading', { name: 'Noch eine Ablesung fehlt' })).toBeVisible();
    expect(within(screen.getByRole('region', { name: 'Abschlag' })).getByText('aktuell 110 €')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Mit mehr ausprobieren' })).not.toBeInTheDocument();
  });
  it('does not call the Abschlag of a year that has not started current', () => {
    const { meter, data } = understandingFixture('one');
    render(<ContractDetail initialMeter={meter} initialData={data} asOf="2025-12-24" />);
    expect(within(screen.getByRole('region', { name: 'Abschlag' })).getByText('100 € ab 1. Januar')).toBeVisible();
  });
  it('switches periods independently of all-meter reading history and preserves management access', async () => {
    const { meter, data } = understandingFixture('gas');
    render(<ContractDetail initialMeter={meter} initialData={data} initialContractId="period-previous" asOf={UNDERSTANDING_AS_OF} />);
    expect(screen.getByRole('heading', { name: '328 € Erstattung' })).toBeInTheDocument();
    expect(screen.getByText(/^abgerechnet am 12\. Feb\. 2026/)).toBeInTheDocument();
    screen.getByRole('combobox', { name: 'Abrechnungszeitraum' }).focus();
    await userEvent.keyboard(' ');
    await userEvent.keyboard('{Home}{Enter}');
    expect(screen.queryByText(/^abgerechnet/)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Erstattung/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Abrechnungsjahr verwalten' }));
    expect(screen.getByLabelText('Beginn')).toHaveValue(data.contracts[0].period_start);
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'Alle Ablesungen' }));
    expect(within(screen.getByRole('dialog', { name: 'Ablesungen' })).getAllByRole('row')).toHaveLength(data.readings.length + 1);
  });
  it('names the assumed end of a long-running open period', () => {
    const { meter, data } = understandingFixture('electricity');
    const contract = { ...data.contracts[0], period_start: '2025-10-18', period_end: undefined };
    const rates = data.ratesByContract[contract.id].map(rate => ({ ...rate, effective_from: '2025-10-18' })).slice(0, 1);
    render(<ContractDetail initialMeter={meter} initialData={{ ...data, contracts: [contract], ratesByContract: { [contract.id]: rates } }} asOf="2026-12-22" />);
    expect(screen.getByText(/^voraussichtlich am 17\. Oktober\. Das Ende ist angenommen/)).toBeVisible();
  });
});

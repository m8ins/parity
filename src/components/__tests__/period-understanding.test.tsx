import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PeriodUnderstanding } from '../PeriodUnderstanding';
import { ContractDetail } from '../contract-detail';
import { understandingFixture, UNDERSTANDING_AS_OF } from '@/lib/understanding-fixture';

vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), back: vi.fn() }) }));
vi.mock('../contract-chart', () => ({ ContractChart: () => <div>Verbrauchsdiagramm</div> }));
// jsdom lacks scrolling; keyboard-driven Radix selection scrolls its option.
Element.prototype.scrollIntoView = vi.fn();
const show = (scenario: string, index = 0) => {
  const { meter, data } = understandingFixture(scenario);
  const contract = data.contracts[index];
  return render(<PeriodUnderstanding meter={meter} contract={contract} readings={data.readings} rates={data.ratesByContract[contract.id]} asOf={UNDERSTANDING_AS_OF} />);
};
describe('Verstehen', () => {
  it.each([
    ['electricity', 0, 'understand-result-due'],
    ['gas', 1, 'understand-result-refund'],
    ['zero', 0, 'understand-result-neutral'],
    ['missing', 0, 'understand-result-neutral'],
  ])('uses the matching status for %s without a color-only outcome', (scenario, index, expected) => {
    const { container } = show(String(scenario), Number(index));
    expect(container.querySelector('.understand-result')).toHaveClass(String(expected));
    expect(container.querySelector('.understand-result')).toHaveTextContent(/Nachzahlung|Erstattung|ausgeglichen|Preise fehlen/);
  });

  it('names the observation interval, assumption and payment basis without claiming actual payments', async () => {
    show('electricity');
    expect(screen.getByRole('heading', { name: 'Voraussichtlich 62 € Nachzahlung' })).toBeInTheDocument();
    expect(screen.getByText('Kosten und Abschlag').closest('details')).not.toHaveAttribute('open');
    expect(screen.getByText('Ablesungen').closest('details')).not.toHaveAttribute('open');
    expect((await screen.findByText('Verbrauchsdiagramm')).compareDocumentPosition(screen.getByText('Kosten und Abschlag')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(screen.getByText('Kosten und Abschlag'));
    expect(screen.getByText(/Tatsächliche Zahlungen sind nicht erfasst/)).toBeVisible();
    expect(screen.getByText(/^Empfohlener Abschlag ab 1\./)).toBeVisible();
    await userEvent.click(screen.getByRole('tab', { name: 'Monatswerte' }));
    expect(screen.getByText(/Nur der durch Ablesungen abgedeckte Zeitraum/)).toBeVisible();
    expect(screen.queryByText('Verbrauchsdiagramm')).toBeNull();
    expect(screen.getByRole('table')).toBeVisible();
    await userEvent.click(screen.getByRole('tab', { name: 'Verlauf' }));
    expect(await screen.findByText('Verbrauchsdiagramm')).toBeVisible();
    expect(screen.queryByRole('table')).toBeNull();
    await userEvent.click(screen.getByText('Wie wird gerechnet?'));
    expect(screen.getByText(/Gleichmäßige Stromverteilung/)).toBeVisible();
  });
  it('names later conditions that would end the recommended payment', () => {
    const { meter, data } = understandingFixture('electricity');
    const contract = { ...data.contracts[0], period_start: '2026-01-01', period_end: '2027-01-01' };
    const [first] = data.ratesByContract[data.contracts[0].id];
    const rate = { ...first, effective_from: '2026-01-01', grundpreis: 10, arbeitspreis: 30, abschlag: 80 };
    const readings = [['2026-01-01', 1000], ['2026-06-15', 2650]].map(([date, value]) =>
      ({ ...data.readings[0], id: String(date), date: String(date), value: Number(value) }));
    const view = (rates: typeof rate[]) => <PeriodUnderstanding meter={meter} contract={contract} readings={readings} rates={rates} asOf="2026-06-15" />;
    const { rerender } = render(view([rate]));
    expect(screen.queryByText(/Trage ihn auch/)).not.toBeInTheDocument();
    rerender(view([rate, { ...rate, id: 'later', effective_from: '2026-11-01', abschlag: 110 }]));
    expect(screen.getByText(/Trage ihn auch bei den Konditionen ab 1. Nov. 2026 ein/)).toBeInTheDocument();
  });
  it('distinguishes recorded refunds from retrospective gas estimates and keeps cubic meter observations', () => {
    show('gas', 1);
    expect(screen.getByRole('heading', { name: '328,00 € Erstattung' })).toBeInTheDocument();
    expect(screen.getByText(/^Erfasste Schlussabrechnung/)).toBeInTheDocument();
    expect(screen.getAllByText(/328,00 €/).length).toBeGreaterThan(0);
    expect(screen.getByText(/1.000 m³ →/)).toHaveTextContent('10.000 kWh');
    expect(screen.queryByText(/Empfohlener Abschlag|Reicht voraussichtlich/)).not.toBeInTheDocument();
  });
  it('keeps observed values when costs are missing and preserves explicit zero costs', () => {
    const missing = show('missing');
    expect(screen.getByText(/Preise fehlen/)).toBeInTheDocument();
    expect(screen.getAllByText('Nicht berechenbar').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/3.040 kWh/).length).toBeGreaterThan(0);
    missing.unmount();
    show('zero');
    expect(screen.getByText('Voraussichtlich ausgeglichen')).toBeInTheDocument();
  });
  it('explains zero or one reading without inventing zero consumption', () => {
    const empty = show('none');
    expect(screen.getByText(/^Noch keine Ablesung\. Nach zwei Ablesungen/)).toBeInTheDocument();
    expect(screen.queryByText('0 kWh')).not.toBeInTheDocument();
    empty.unmount();
    show('one');
    expect(screen.getByText(/Noch eine Ablesung/)).toBeInTheDocument();
    expect(screen.getByText('3.650 kWh')).toBeInTheDocument();
    expect(screen.queryByText(/Abgeleiteter Verbrauch/)).not.toBeInTheDocument();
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
    expect(screen.getByRole('button', { name: 'Details bearbeiten' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: meter.name }));
    await userEvent.click(screen.getByRole('button', { name: 'Alle Ablesungen' }));
    expect(screen.getByRole('heading', { name: 'Ablesungen' })).toHaveFocus();
    expect(screen.queryByRole('combobox', { name: 'Abrechnungszeitraum' })).toBeNull();
    expect(screen.getAllByRole('row')).toHaveLength(data.readings.length + 1);
  });
  it('says that a gas estimate is too early instead of showing an amount in summer', async () => {
    const { meter, data } = understandingFixture('gas');
    const contract = { ...data.contracts[0], period_start: '2026-04-01', period_end: '2027-04-01' };
    const readings = data.readings.filter(r => r.date >= '2026-04-01');
    render(<PeriodUnderstanding meter={meter} contract={contract} readings={readings} rates={data.ratesByContract[contract.id]} asOf="2026-11-01" />);
    expect(screen.getByText(/Noch zu früh für eine Prognose/)).toBeVisible();
    expect(screen.queryByText(/Voraussichtlich/)).toBeNull();
    expect(await screen.findByText('Verbrauchsdiagramm')).toBeVisible();
  });
  it('names the assumed end of a long-running open period', () => {
    const { meter, data } = understandingFixture('electricity');
    const contract = { ...data.contracts[0], period_start: '2025-10-18', period_end: undefined };
    const rates = data.ratesByContract[contract.id].map(rate => ({ ...rate, effective_from: '2025-10-18' })).slice(0, 1);
    render(<ContractDetail initialMeter={meter} initialData={{ ...data, contracts: [contract], ratesByContract: { [contract.id]: rates } }} asOf="2026-12-22" />);
    expect(screen.getByText(/^voraussichtlich am 17\. Oktober\. Das Ende ist angenommen/)).toBeVisible();
  });
});

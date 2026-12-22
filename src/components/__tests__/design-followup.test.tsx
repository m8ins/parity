import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ContractCard } from '../contract-card';
import { ContractDetail } from '../contract-detail';
import { Dashboard } from '../dashboard';
import { DeleteMeterDialog } from '../DeleteMeterDialog';
import { understandingFixture, UNDERSTANDING_AS_OF } from '@/lib/understanding-fixture';
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('../contract-chart', () => ({ ContractChart: () => <div>Verbrauchsdiagramm</div> }));
const { meter, data } = understandingFixture('electricity');

describe('Ergebnis finden und verwalten', () => {
  it('öffnet aus der Card den tatsächlichen Zähler und hält Saldo und Wort zusammen', () => {
    render(<ContractCard meter={meter} meterData={data} asOf={UNDERSTANDING_AS_OF} />);
    expect(within(screen.getByRole('heading', { level: 2, name: meter.name })).getByRole('link')).toHaveAttribute('href', `/meter/${meter.id}`);
    expect(screen.getByText('62 €').parentElement).toHaveTextContent('62 € Nachzahlung');
    expect(screen.getByText('bis 31. Dezember')).toBeVisible();
    expect(screen.getByText('Abschlag 110 €')).toBeVisible();
  });
  it('behält den Detailzugang ohne Abrechnungszeitraum', () => {
    render(<ContractCard meter={meter} meterData={{ contracts: [], readings: [], ratesByContract: {} }} />);
    expect(screen.getByText('Kein Abrechnungsjahr')).toBeVisible();
    expect(screen.getByRole('link', { name: meter.name })).toHaveAttribute('href', `/meter/${meter.id}`);
  });
  it('führt mit und ohne Zähler zur Einrichtung', () => {
    const { rerender } = render(<Dashboard meters={[meter]} data={{ [meter.id]: data }} />);
    expect(screen.getByRole('link', { name: 'Zähler hinzufügen' })).toHaveAttribute('href', '/zaehler-hinzufuegen');
    rerender(<Dashboard meters={[]} data={{}} />);
    expect(screen.getByRole('link', { name: 'Zähler hinzufügen' })).toHaveAttribute('href', '/zaehler-hinzufuegen');
  });
  it('hält Aufgabe und vollständigen langen Zählernamen im Löschdialog getrennt', () => {
    const longName = 'Strom im Keller und in der Einliegerwohnung mit einem sehr langen eindeutigen Namen';
    render(<DeleteMeterDialog meter={{ ...meter, name: longName }} open onOpenChange={vi.fn()} onDeleted={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Zähler entfernen' })).toBeVisible();
    expect(screen.getByText(longName)).toBeVisible();
    expect(screen.getByRole('dialog', { name: 'Zähler entfernen' })).toHaveAccessibleDescription(new RegExp(longName));
    expect(screen.getByRole('button', { name: 'Abbrechen' })).toHaveFocus();
    expect(screen.getByText(/Abrechnungsergebnisse werden dauerhaft gelöscht/)).toBeVisible();
  });
  it('benennt Umbenennen explizit, während die Seitenüberschrift die Identität behält', async () => {
    render(<ContractDetail initialMeter={meter} initialData={data} asOf={UNDERSTANDING_AS_OF} />);
    const title = screen.getByRole('heading', { level: 1, name: /Strom.*Keller/ });
    expect(within(title).getByRole('button', { name: `${meter.name} umbenennen` })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: `${meter.name} umbenennen` }));
    expect(await screen.findByLabelText('Zählername')).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByLabelText('Zählername')).toBeNull();
  });
});

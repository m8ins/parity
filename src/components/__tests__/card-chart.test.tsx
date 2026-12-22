import { describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { ContractCard } from '../contract-card';
import { understandingFixture, UNDERSTANDING_AS_OF } from '@/lib/understanding-fixture';
import type { Contract } from '@/lib/types';

const show = (scenario: string, asOf = UNDERSTANDING_AS_OF, change: Partial<Contract> = {}) => {
  const { meter, data } = understandingFixture(scenario);
  const contracts = [{ ...data.contracts[0], ...change }, ...data.contracts.slice(1)];
  return render(<ContractCard meter={meter} meterData={{ ...data, contracts }} asOf={asOf} />);
};
describe('Zähler-Card', () => {
  it('beschreibt das Diagramm mit denselben Zahlen wie den Saldo', () => {
    show('electricity');
    expect(screen.getByRole('img', { name: /Die Abschläge decken .* €, das ergibt 62 € Nachzahlung/ })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '62 € Nachzahlung, gemessen an null' })).toBeInTheDocument();
    expect(screen.getByText(/^\d+ € empfohlen$/)).toBeVisible();
  });
  it('rät bei erwarteter Erstattung nicht zum Senken', () => {
    show('gas');
    expect(screen.getByText('Erstattung')).toBeVisible();
    expect(screen.getByText('reicht')).toBeVisible();
    expect(screen.queryByText(/empfohlen/)).toBeNull();
  });
  it('erklärt, wenn der Abschlag nicht mehr angepasst werden kann', () => {
    show('electricity', '2026-12-10');
    expect(screen.getByText('zu spät zum Anpassen')).toBeVisible();
    expect(screen.queryByText(/empfohlen/)).toBeNull();
  });
  it('nennt einen gespeicherten späteren Abschlag, der zu niedrig ist', () => {
    const { meter, data } = understandingFixture('electricity');
    const id = data.contracts[0].id, [first, current] = data.ratesByContract[id];
    const recommended = Number(/^\d+/.exec(render(<ContractCard meter={meter} meterData={data} asOf="2026-09-15" />).getByText(/empfohlen$/).textContent!)![0]);
    cleanup();
    const next = { ...current, id: 'next', effective_from: '2026-10-01', abschlag: recommended };
    const drop = { ...current, id: 'drop', effective_from: '2026-11-01', abschlag: 20 };
    render(<ContractCard meter={meter} meterData={{ ...data, ratesByContract: { ...data.ratesByContract, [id]: [first, current, next, drop] } }} asOf="2026-09-15" />);
    expect(screen.getByText('ab 1. November zu niedrig')).toBeVisible();
  });
  it('rät bei einem später sinkenden Abschlag nicht zu weniger', () => {
    const { meter, data } = understandingFixture('electricity');
    const id = data.contracts[0].id, [first, current] = data.ratesByContract[id];
    const rates = [first, { ...current, abschlag: 200 }, { ...current, id: 'drop', effective_from: '2026-11-01', abschlag: 0 }];
    render(<ContractCard meter={meter} meterData={{ ...data, ratesByContract: { ...data.ratesByContract, [id]: rates.map(rate => ({ ...rate, arbeitspreis: 45 })) } }} asOf="2026-09-15" />);
    expect(screen.getByText('ab 1. November zu niedrig')).toBeVisible();
    expect(screen.queryByText(/empfohlen/)).toBeNull();
  });
  it('fragt nach dem Jahresende nach der Abrechnung', () => {
    show('electricity', '2027-01-05');
    expect(screen.getByText('Ist die Abrechnung da?')).toBeVisible();
    expect(screen.getByText('seit 31. Dezember vorbei')).toBeVisible();
    expect(screen.getByText(/^Prognose \d+ € Nachzahlung$/)).toBeVisible();
    expect(screen.queryByRole('img')).toBeNull();
  });
  it('zeigt nach der Abrechnung das tatsächliche Ergebnis ohne Schätzung', () => {
    show('electricity', '2027-02-01', { settlement_amount: -80 });
    expect(screen.getByText('80 €')).toBeVisible();
    expect(screen.getByText('abgerechnet')).toBeVisible();
    expect(screen.queryByRole('img')).toBeNull();
  });
  it.each([['none', 'Noch keine Ablesung'], ['one', 'Noch eine Ablesung fehlt'], ['missing', 'Preise fehlen']])('erfindet bei %s keinen Betrag', (scenario, title) => {
    show(scenario);
    expect(screen.getByText(title)).toBeVisible();
    expect(screen.queryByRole('img')).toBeNull();
  });
});

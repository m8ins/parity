import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ContractCard } from '../contract-card';
import { readingFixture } from '@/lib/reading-fixture';
import type { MeterData } from '@/lib/types';
const meter = readingFixture.initialMeters[0];
const data = readingFixture.initialData[meter.id];
const show = (meterData: MeterData) => render(<ContractCard meter={meter} meterData={meterData} asOf="2026-11-16" />);
describe('Fehlende Prognose', () => {
  it('nennt den fehlenden Zeitraum statt eines Betrags', () => {
    show(data);
    expect(screen.getByText('Kein Abrechnungsjahr')).toBeVisible();
    expect(screen.queryByText(/0 €/)).toBeNull();
  });
  it('nennt die fehlende Ablesung und behält einen Abschlag von 0', () => {
    const contract = { id: 'c1', meter_id: meter.id, period_start: '2026-11-01', created_at: '', updated_at: '' };
    show({ ...data, contracts: [contract], ratesByContract: { c1: [{ id: 'r1', contract_id: 'c1', effective_from: '2026-11-01', grundpreis: 0, arbeitspreis: 0, abschlag: 0, umrechnungsfaktor: 1, created_at: '' }] } });
    expect(screen.getByText('Noch keine Ablesung im Abrechnungsjahr')).toBeVisible();
    expect(screen.queryByText(/Nachzahlung|Erstattung|reicht/)).toBeNull();
    expect(screen.getByText('Abschlag 0 €')).toBeVisible();
  });
});

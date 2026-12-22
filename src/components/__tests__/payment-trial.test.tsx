import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ContractDetail } from '../contract-detail';
import { entriesFor, understandingFixture } from '@/lib/understanding-fixture';

const { rpc, loadMeterData } = vi.hoisted(() => ({ rpc: vi.fn(), loadMeterData: vi.fn() }));
vi.mock('@/lib/contracts', async original => ({ ...await original<typeof import('@/lib/contracts')>(), loadMeterData }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc }) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
const { meter, data } = understandingFixture('electricity');
const contract = data.contracts[0], rates = data.ratesByContract[contract.id];
const show = () => render(<ContractDetail initialMeter={meter} initialData={data} asOf="2026-11-16" />);
const click = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));
const balance = () => screen.getByRole('heading', { level: 2, name: /Nachzahlung|Erstattung|ausgeglichen/ }).textContent;

beforeEach(() => { vi.clearAllMocks(); sessionStorage.clear(); loadMeterData.mockResolvedValue(data); });
describe('Abschlag ausprobieren', () => {
  it('simuliert ohne zu speichern und lässt sich zurücksetzen', async () => {
    show();
    const before = balance();
    await click(/gleicht aus/);
    expect(balance()).toMatch(/Erstattung|ausgeglichen/);
    expect(screen.getByText(/^mit .* ab 1\. Dezember/)).toBeVisible();
    await click('Zurücksetzen');
    expect(balance()).toBe(before);
    await click('Mit mehr ausprobieren');
    expect(screen.getByText('111 €')).toBeVisible();
    expect(rpc).not.toHaveBeenCalled();
  });
  it('trägt die Änderung erst nach Rückfrage ab dem nächsten Monat ein und behält die Preise', async () => {
    rpc.mockResolvedValue({ data: contract.id, error: null });
    loadMeterData.mockResolvedValue({ ...data, ratesByContract: { ...data.ratesByContract, [contract.id]: [...rates, { ...rates[1], effective_from: '2026-12-01', abschlag: 111 }] } });
    show(); await click('Mit mehr ausprobieren'); await click('Beim Anbieter geändert');
    expect(screen.getByText('111 € ab 1. Dezember eintragen?')).toBeVisible();
    expect(rpc).not.toHaveBeenCalled();
    await click('Eintragen');
    expect(rpc).toHaveBeenCalledWith('change_year_value', expect.objectContaining({ p_payload: { year_id: contract.id, kind: 'payment', valid_from: '2026-12-01', expected: null, entry: { abschlag: 111 } } }));
    expect(await screen.findByText('111 € ab 1. Dezember')).toBeVisible();
    expect(sessionStorage).toHaveLength(0);
  });
  it('wiederholt einen unbestätigten Auftrag unverändert und sperrt solange andere Werte', async () => {
    rpc.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: contract.id, error: null });
    show(); await click('Mit mehr ausprobieren'); await click('Beim Anbieter geändert'); await click('Eintragen');
    expect(await screen.findByRole('alert')).toHaveTextContent('Noch nicht bestätigt');
    expect(screen.getByRole('button', { name: 'Mit mehr ausprobieren' })).toBeDisabled();
    await click('Speicherung prüfen');
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
  });
  it('sendet nichts, solange eine andere Änderung unbestätigt ist', async () => {
    sessionStorage.setItem(`parity:change:${meter.user_id}:${contract.id}`, JSON.stringify({ requestId: 'older' }));
    show(); await click('Mit mehr ausprobieren'); await click('Beim Anbieter geändert'); await click('Eintragen');
    expect(await screen.findByRole('alert')).toHaveTextContent('frühere Änderung');
    expect(rpc).not.toHaveBeenCalled();
  });
  it('nennt später eingetragene Abschläge, die den neuen wieder beenden', async () => {
    const later = { ...rates[1], effective_from: '2026-11-01', abschlag: 90 };
    render(<ContractDetail initialMeter={meter} initialData={{ ...data, ratesByContract: { ...data.ratesByContract, [contract.id]: [...rates, later] }, entriesByContract: { ...data.entriesByContract, [contract.id]: entriesFor([...rates, later], false) } }} asOf="2026-09-15" />);
    expect(screen.getByText(/^Ab 1\. November ist schon ein anderer Abschlag eingetragen/)).toBeVisible();
    await click(/gleicht aus/);
    expect(screen.getByText(/^mit .* ab 1\. Oktober/)).toBeVisible();
    expect(screen.getByText(/^Ab 1\. November ist schon ein anderer Abschlag eingetragen/)).toBeVisible();
  });
  it('nennt auch einen späteren Eintrag, der heute nichts ändert', async () => {
    const same = { kind: 'payment' as const, valid_from: '2026-11-01', values: { abschlag: rates.at(-1)!.abschlag } };
    render(<ContractDetail initialMeter={meter} initialData={{ ...data, entriesByContract: { ...data.entriesByContract, [contract.id]: [...data.entriesByContract[contract.id], same] } }} asOf="2026-09-15" />);
    await click('Mit mehr ausprobieren');
    expect(screen.getByText(/^Ab 1\. November ist schon ein anderer Abschlag eingetragen/)).toBeVisible();
  });
});

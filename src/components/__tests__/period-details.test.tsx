import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ContractDetail } from '../contract-detail';
import { understandingFixture } from '@/lib/understanding-fixture';

const { rpc, refresh, loadMeterData } = vi.hoisted(() => ({ rpc: vi.fn(), loadMeterData: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ refresh, push: vi.fn() }) }));
vi.mock('@/lib/contracts', async original => ({ ...await original<typeof import('@/lib/contracts')>(), loadMeterData }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc }) }));

const fixture = understandingFixture('electricity');
const period = fixture.data.contracts[0];
const stored = { starts_on: '2026-01-01', ends_before: '2027-01-01', provider: 'Stadtwerke Beispiel', settlement_amount: null, settlement_date: null, expected_usage: null };
async function edit() {
  const user = userEvent.setup();
  render(<ContractDetail initialMeter={fixture.meter} initialData={fixture.data} />);
  await user.click(screen.getByRole('button', { name: 'Abrechnungsjahr verwalten' }));
  await user.click(screen.getByRole('button', { name: 'Details bearbeiten' }));
  await user.clear(screen.getByLabelText('Anbieter', { exact: true }));
  await user.type(screen.getByLabelText('Anbieter', { exact: true }), 'Neuer Anbieter');
  return user;
}
describe('Period details writes', () => {
  beforeEach(() => { vi.clearAllMocks(); loadMeterData.mockResolvedValue({ ...fixture.data, contracts: [{ ...period, provider: 'Neuer Anbieter' }] }); });
  it('confirms the server row through the account-checked RPC with an expected snapshot', async () => {
    rpc.mockResolvedValue({ data: { ...stored, provider: 'Neuer Anbieter' }, error: null });
    const user = await edit();
    await user.click(screen.getByRole('button', { name: 'Details speichern' }));
    expect(rpc).toHaveBeenCalledWith('save_billing_year', { p_year_id: period.id, p_expected: stored,
      p_target: { starts_on: period.period_start, provider: 'Neuer Anbieter', expected_usage: null } });
    expect(await screen.findByText('Neuer Anbieter', { exact: true })).toBeVisible();
    expect(refresh).toHaveBeenCalledOnce();
  });
  it('keeps edits after a conflict and retries the same absolute target and snapshot', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: '40001' } }).mockResolvedValueOnce({ data: { ...stored, provider: 'Neuer Anbieter' }, error: null });
    const user = await edit();
    await user.click(screen.getByRole('button', { name: 'Details speichern' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Zeitraum wurde inzwischen geändert');
    expect(screen.getByLabelText('Anbieter', { exact: true })).toHaveValue('Neuer Anbieter');
    expect(refresh).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Details speichern' }));
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
    expect(refresh).toHaveBeenCalledOnce();
  });
  it('keeps an unavailable-RPC error beside the form and hides it on other views', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202' } });
    const user = await edit();
    await user.click(screen.getByRole('button', { name: 'Details speichern' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Speicherung ist derzeit nicht verfügbar');
    expect(screen.getByLabelText('Anbieter', { exact: true })).toHaveValue('Neuer Anbieter');
    await user.click(screen.getByRole('button', { name: fixture.meter.name }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(refresh).not.toHaveBeenCalled();
  });
  it('says that a running contract changes in every year and stores the yearly usage', async () => {
    rpc.mockResolvedValue({ data: stored, error: null });
    const user = await edit();
    expect(screen.getByText(/Gilt für den ganzen Vertrag/)).toBeVisible();
    await user.type(screen.getByLabelText('Jahresverbrauch in kWh'), '3.200');
    await user.click(screen.getByRole('button', { name: 'Details speichern' }));
    expect(rpc.mock.calls[0][1].p_target.expected_usage).toBe(3200);
  });
});

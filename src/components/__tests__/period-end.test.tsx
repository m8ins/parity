import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PeriodEndDialog } from '../PeriodEndDialog';
import { ContractDetail } from '../contract-detail';
import { understandingFixture } from '@/lib/understanding-fixture';
const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc }) }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ refresh: vi.fn(), back: vi.fn() }) }));
const fixture = understandingFixture('gas');
const period = { ...fixture.data.contracts[0], period_start: '2025-11-01', period_end: undefined };
const stored = { starts_on: '2025-11-01', ends_before: null, provider: 'Stadtwerke Beispiel', settlement_amount: null, settlement_date: null, expected_usage: null };
const onSaved = vi.fn(), onClose = vi.fn();
beforeEach(() => { vi.clearAllMocks(); sessionStorage.clear(); });
describe('billing period end', () => {
  it('shows a truly open period with an obvious end action and permits a future condition', async () => {
    render(<ContractDetail initialMeter={fixture.meter} initialData={{ ...fixture.data, contracts: [period] }} asOf="2026-11-16" />);
    expect(screen.getByText(/seit November 2025/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ende festlegen' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Abrechnungsjahr verwalten' }));
    expect(screen.getByRole('button', { name: 'Ende festlegen' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: fixture.meter.name }));
    await userEvent.click(screen.getByRole('button', { name: 'Preise und Abschlag' }));
    expect(screen.getByRole('heading', { name: 'Aktuell gültig' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ändern' }));
    expect(screen.getByLabelText('Gültig ab')).toHaveValue('2026-11-16');
    expect(screen.getByLabelText('Gültig ab')).not.toHaveAttribute('max');
  });
  it('stores the next boundary for the inclusive day and uses only a confirmed result', async () => {
    rpc.mockResolvedValue({ data: { ...stored, ends_before: '2026-11-01' }, error: null });
    render(<PeriodEndDialog period={period} open onSaved={onSaved} onClose={onClose} />);
    await userEvent.type(screen.getByLabelText('Bis einschließlich (optional)'), '2026-10-31');
    await userEvent.click(screen.getByRole('button', { name: 'Zeitraumende speichern' }));
    expect(rpc).toHaveBeenCalledWith('save_billing_year', { p_year_id: period.id, p_expected: stored, p_target: { ends_before: '2026-11-01' } });
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ period_end: '2026-11-01' }));
  });
  it('preserves failed input and retries the same absolute change without reporting success', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'lost' } }).mockResolvedValueOnce({ data: { ...stored, ends_before: '2027-01-01' } });
    render(<PeriodEndDialog period={period} open onSaved={onSaved} onClose={onClose} />);
    await userEvent.type(screen.getByLabelText('Bis einschließlich (optional)'), '2026-12-31');
    await userEvent.click(screen.getByRole('button', { name: 'Zeitraumende speichern' }));
    expect(screen.getByRole('alert')).toBeInTheDocument(); expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Bis einschließlich (optional)')).toHaveValue('2026-12-31');
    await userEvent.click(screen.getByRole('button', { name: 'Zeitraumende speichern' }));
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
  });
  it('prevents duplicate sends and protects cancelling edited input', async () => {
    let finish!: (value: unknown) => void; rpc.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    render(<PeriodEndDialog period={period} open onSaved={onSaved} onClose={onClose} />);
    await userEvent.type(screen.getByLabelText('Bis einschließlich (optional)'), '2026-12-31');
    await userEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    await userEvent.click(screen.getByRole('button', { name: 'Weiter bearbeiten' }));
    await userEvent.dblClick(screen.getByRole('button', { name: 'Zeitraumende speichern' }));
    expect(rpc).toHaveBeenCalledOnce(); await userEvent.keyboard('{Escape}'); expect(onClose).not.toHaveBeenCalled();
    finish({ data: { ...stored, ends_before: '2027-01-01' } }); await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  });
});

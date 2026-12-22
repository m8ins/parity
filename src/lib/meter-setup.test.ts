import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { initialSetupValues, loadSetupDraft, sendSetup, setupDraft, setupOutcome, validateSetup, type SetupValues } from './meter-setup';

const today = '2026-12-22';
const valid: SetupValues = { ...initialSetupValues(), provider: ' Stadtwerke ', arbeitspreis: '34,2', grundpreis: '12,50', start: '2026-05-01', abschlag: '78', reading_start: '22.118', reading_today: '23.880' };
const rpc = vi.fn();
const client = { auth: { getUser: async () => ({ data: { user: { id: 'u1' } }, error: null }) }, rpc } as unknown as SupabaseClient;
const calls = (name: string) => rpc.mock.calls.filter(call => call[0] === name).map(call => call[1]);
const saves = () => rpc.mockResolvedValue({ data: 'm1', error: null });

beforeEach(() => { sessionStorage.clear(); rpc.mockReset(); });

describe('validateSetup', () => {
  it('accepts zero, German decimals and either reading alone', () => {
    expect(validateSetup(valid, today)).toEqual({});
    expect(validateSetup({ ...valid, abschlag: '0', grundpreis: '0' }, today)).toEqual({});
    expect(validateSetup({ ...valid, reading_today: '' }, today)).toEqual({});
    expect(validateSetup({ ...valid, reading_start: '' }, today)).toEqual({});
  });
  it('needs one reading and names the field that is asked for', () => {
    const none = { ...valid, reading_start: '', reading_today: '' };
    expect(Object.keys(validateSetup(none, today))).toEqual(['reading_today']);
    expect(Object.keys(validateSetup({ ...none, start: today }, today))).toEqual(['reading_start']);
  });
  it('catches euros instead of cents, swapped digits and unreadable numbers', () => {
    expect(validateSetup({ ...valid, arbeitspreis: '0,34' }, today).arbeitspreis).toMatch('Cent');
    expect(validateSetup({ ...valid, reading_today: '22.018' }, today).reading_today).toMatch('Zahlendreher');
    for (const value of ['-1', '34.2', 'NaN', '1e9']) expect(validateSetup({ ...valid, arbeitspreis: value }, today)).toHaveProperty('arbeitspreis');
  });
  it('keeps the start within the last twelve months', () => {
    for (const start of ['', '2099-01-01', '2026-02-30', '2025-12-22']) expect(validateSetup({ ...valid, start }, today)).toHaveProperty('start');
    expect(validateSetup({ ...valid, start: '2025-12-23' }, today)).toEqual({});
  });
  it('asks for a positive factor only for gas', () => {
    expect(validateSetup({ ...valid, umrechnungsfaktor: '0' }, today)).toEqual({});
    expect(validateSetup({ ...valid, type: 'gas', umrechnungsfaktor: '0' }, today)).toHaveProperty('umrechnungsfaktor');
  });
  it('needs neither prices nor payment, factor or yearly usage', () => {
    expect(validateSetup({ ...valid, type: 'gas', arbeitspreis: '', grundpreis: '', abschlag: '', umrechnungsfaktor: '', expected_usage: '' }, today)).toEqual({});
    expect(validateSetup({ ...valid, expected_usage: '0' }, today)).toHaveProperty('expected_usage');
  });
});

describe('setupOutcome', () => {
  it('forecasts from two readings and says what is missing with one', () => {
    expect(setupOutcome(valid, today)).toMatchObject({ state: 'forecast', lastDay: '2027-04-30' });
    expect(setupOutcome({ ...valid, reading_start: '' }, today)).toMatchObject({ balance: null, hint: { title: 'Noch eine Ablesung fehlt' } });
  });
  it('names missing prices and forecasts from the yearly usage of the last bill', () => {
    expect(setupOutcome({ ...valid, arbeitspreis: '' }, today)).toMatchObject({ balance: null, hint: { title: 'Preise fehlen' } });
    expect(setupOutcome({ ...valid, abschlag: '' }, today)).toMatchObject({ balance: null, hint: { title: 'Abschlag fehlt' } });
    expect(setupOutcome({ ...valid, reading_start: '', expected_usage: '3.000' }, today)).toMatchObject({ state: 'forecast', hint: null });
  });
  it('shows no amount for gas before enough of the heating season is measured', () => {
    const gas: SetupValues = { ...valid, type: 'gas', umrechnungsfaktor: '10,3', reading_start: '7.893', reading_today: '7.993' };
    expect(setupOutcome(gas, '2026-07-15')).toMatchObject({ balance: null, hint: { title: 'Noch zu früh für eine Prognose' } });
  });
});

describe('sendSetup', () => {
  it('saves everything in one request, unknown values as unknown', async () => {
    saves();
    expect(await sendSetup(client, 'u1', setupDraft({ ...valid, grundpreis: '', expected_usage: '2.900' }, today))).toEqual({ status: 'saved' });
    expect(calls('create_meter')).toHaveLength(1);
    expect(calls('create_meter')[0].p_payload).toEqual({ name: 'Strom', type: 'electricity', provider: 'Stadtwerke', starts_on: '2026-05-01',
      grundpreis: null, arbeitspreis: 34.2, abschlag: 78, umrechnungsfaktor: 1, expected_usage: 2900, readings: [{ date: '2026-05-01', value: 22118 }, { date: today, value: 23880 }] });
    expect(sessionStorage).toHaveLength(0);
  });
  it('sends only the readings that are known', async () => {
    saves();
    await sendSetup(client, 'u1', setupDraft({ ...valid, reading_start: '' }, today));
    expect(calls('create_meter')[0].p_payload.readings).toEqual([{ date: today, value: 23880 }]);
  });
  it('repeats a lost answer with the identical request', async () => {
    rpc.mockRejectedValueOnce(new Error('lost'));
    expect(await sendSetup(client, 'u1', setupDraft(valid, today))).toEqual({ status: 'uncertain' });
    const stored = loadSetupDraft('u1')!;
    expect(loadSetupDraft('u2')).toBeNull();
    saves();
    await sendSetup(client, 'u1', stored);
    expect(calls('create_meter')[1]).toEqual(calls('create_meter')[0]);
    expect(loadSetupDraft('u1')).toBeNull();
  });
  it('releases the input after a definite rejection', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '22023' } });
    expect(await sendSetup(client, 'u1', setupDraft(valid, today))).toEqual({ status: 'rejected' });
    expect(loadSetupDraft('u1')).toBeNull();
  });
  it('sends nothing without session storage or for another account', async () => {
    expect(await sendSetup(client, 'u2', setupDraft(valid, today))).toEqual({ status: 'unsent' });
    const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(await sendSetup(client, 'u1', setupDraft(valid, today))).toEqual({ status: 'storage' });
    expect(await sendSetup(client, 'u1', setupDraft(valid, today), true)).toEqual({ status: 'uncertain' });
    storage.mockRestore();
    expect(rpc).not.toHaveBeenCalled();
  });
});

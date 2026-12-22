import type { SupabaseClient } from '@supabase/supabase-js';
import { addOneYear } from './contracts';
import { periodOutcome, type PeriodOutcome } from './outcome';
import { discardReadingDraft, rejectedCodes, sendReading } from './reading-request';
import { readingSchema } from './readings';
import { ELECTRICITY_WEIGHTS, GAS_WEIGHTS, type MeterType } from './types';

export interface SetupValues {
  type: MeterType; name: string;
  provider: string; arbeitspreis: string; grundpreis: string; umrechnungsfaktor: string;
  start: string; abschlag: string; reading_start: string; reading_today: string;
}
export type SetupField = keyof SetupValues;
export type SetupErrors = Partial<Record<SetupField, string>>;
export const typeName = { electricity: 'Strom', gas: 'Gas' } as const;

export function localToday() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
export function initialSetupValues(): SetupValues {
  return { type: 'electricity', name: typeName.electricity, provider: '', arbeitspreis: '', grundpreis: '', umrechnungsfaktor: '', start: '', abschlag: '', reading_start: '', reading_today: '' };
}
/** Fields per step. A year that starts today has only one reading to ask for. */
export function setupSteps(values: SetupValues, today: string): SetupField[][] {
  return [
    ['type', 'name'],
    ['provider', 'arbeitspreis', 'grundpreis', ...(values.type === 'gas' ? ['umrechnungsfaktor' as const] : [])],
    ['start', 'abschlag', 'reading_start', ...(values.start === today ? [] : ['reading_today' as const])],
  ];
}
export function setupNumber(value: string) {
  const result = readingSchema.shape.value.safeParse(value);
  return result.success ? result.data : NaN;
}

/** A price below one cent is one typed in euros. */
export function centPriceError(value: string) {
  const price = setupNumber(value);
  return price > 0 && price < 1 ? 'Bitte in Cent angeben, nicht in Euro.' : undefined;
}

export function validateSetup(values: SetupValues, today = localToday()): SetupErrors {
  const errors: SetupErrors = {};
  if (values.name.trim().length < 2) errors.name = 'Bitte einen Namen mit mindestens zwei Zeichen eingeben.';
  if (!readingSchema.shape.date.safeParse(values.start).success) errors.start = 'Bitte ein gültiges Datum eingeben, das nicht in der Zukunft liegt.';
  else if (addOneYear(values.start) <= today) errors.start = 'Der Beginn muss in den letzten zwölf Monaten liegen.';
  const asked = setupSteps(values, today).flat(), hasToday = asked.includes('reading_today');
  for (const key of ['arbeitspreis', 'grundpreis', 'umrechnungsfaktor', 'abschlag', 'reading_start', 'reading_today'] as const) {
    if (!asked.includes(key)) continue;
    const empty = !values[key].trim();
    if (empty && !key.startsWith('reading_')) errors[key] = 'Bitte eintragen.';
    if (!empty && !Number.isFinite(setupNumber(values[key]))) errors[key] = 'Nur Ziffern eingeben, Nachkommastellen mit Komma.';
  }
  const inEuros = centPriceError(values.arbeitspreis);
  if (inEuros) errors.arbeitspreis = inEuros;
  if (values.type === 'gas' && setupNumber(values.umrechnungsfaktor) === 0) errors.umrechnungsfaktor = 'Der Faktor muss größer als 0 sein.';
  if (!values.reading_start.trim() && !(hasToday && values.reading_today.trim())) errors[hasToday ? 'reading_today' : 'reading_start'] = 'Trag mindestens einen Stand ein.';
  if (hasToday && setupNumber(values.reading_today) < setupNumber(values.reading_start)) errors.reading_today = 'Kleiner als der Stand zu Beginn. Zahlendreher?';
  return errors;
}

/** The known readings, oldest first. At least one once the values are valid. */
function setupReadings(values: SetupValues, today: string) {
  return [
    { date: values.start, input: values.reading_start },
    ...(values.start === today ? [] : [{ date: today, input: values.reading_today }]),
  ].filter(reading => reading.input.trim()).map(reading => ({ ...reading, value: setupNumber(reading.input) }));
}

/** What the overview will show once these values are saved. */
export function setupOutcome(values: SetupValues, today: string): PeriodOutcome {
  const id = 'setup', created_at = '';
  const { grundpreis, arbeitspreis, abschlag, umrechnungsfaktor } = setupPayload(values, today);
  return periodOutcome(
    // The same monthly shares the database stores for a new meter.
    { id, user_id: id, name: values.name, type: values.type, monthly_distribution: values.type === 'gas' ? GAS_WEIGHTS : ELECTRICITY_WEIGHTS, created_at, updated_at: created_at },
    { id, meter_id: id, period_start: values.start, created_at, updated_at: created_at },
    setupReadings(values, today).map(({ date, value }) => ({ id: date, meter_id: id, date, value, created_at })),
    [{ id, contract_id: id, effective_from: values.start, grundpreis, arbeitspreis, abschlag, umrechnungsfaktor, created_at }], today);
}

function setupPayload(values: SetupValues, today: string) {
  const [first] = setupReadings(values, today);
  return { name: values.name.trim(), type: values.type, provider: values.provider.trim(), period_start: values.start, period_end: null,
    grundpreis: setupNumber(values.grundpreis), arbeitspreis: setupNumber(values.arbeitspreis), abschlag: setupNumber(values.abschlag),
    umrechnungsfaktor: values.type === 'gas' ? setupNumber(values.umrechnungsfaktor) : 1,
    reading_date: first.date, reading_value: first.value };
}

/** One exact request. Repeating it, even on a later day, never creates a second meter. */
export interface SetupDraft {
  values: SetupValues; today: string; requestId: string; readingRequestId: string;
  /** Known not to have reached the server: kept only so the input survives signing in again. */ unsent?: boolean;
}
export const setupDraft = (values: SetupValues, today: string): SetupDraft =>
  ({ values, today, requestId: crypto.randomUUID(), readingRequestId: crypto.randomUUID() });

const storageKey = (userId: string) => `parity:meter-setup:${userId}`;
/** An unconfirmed or unsent request from an earlier attempt. */
export function loadSetupDraft(userId: string): SetupDraft | null {
  try {
    const draft = JSON.parse(sessionStorage.getItem(storageKey(userId)) ?? 'null') as SetupDraft | null;
    return draft?.requestId && draft.readingRequestId && draft.today && Object.keys(validateSetup(draft.values, draft.today)).length === 0 ? draft : null;
  } catch { return null; }
}
export function forgetSetupDraft(userId: string) {
  try { sessionStorage.removeItem(storageKey(userId)); } catch { /* the same request stays safe to repeat */ }
}

/** `readingSaved` is false when the meter exists but today's reading still has to be entered. */
export type SetupResult = { status: 'saved'; meterId: string; readingSaved: boolean } | { status: 'rejected' | 'uncertain' | 'unsent' | 'storage' };

/** Creates the meter with its first reading, then adds today's reading as its own request.
 * `repeated`: an earlier attempt may have been saved, so the outcome stays open until confirmed. */
export async function sendSetup(client: SupabaseClient, userId: string, draft: SetupDraft, repeated = false): Promise<SetupResult> {
  try { sessionStorage.setItem(storageKey(userId), JSON.stringify(draft)); }
  catch { return { status: repeated ? 'uncertain' : 'storage' }; }
  const unsent = (): SetupResult => {
    if (repeated) return { status: 'uncertain' };
    // If this fails, the stored request counts as unconfirmed, which is safe too.
    try { sessionStorage.setItem(storageKey(userId), JSON.stringify({ ...draft, unsent: true })); } catch { /* see above */ }
    return { status: 'unsent' };
  };
  try {
    const session = await client.auth.getUser();
    if (session.error || session.data.user?.id !== userId) return unsent();
  } catch { return unsent(); }
  try {
    const { data: meterId, error } = await client.rpc('setup_meter', { p_request_id: draft.requestId, p_payload: setupPayload(draft.values, draft.today) });
    if (error && rejectedCodes.includes(error.code)) { forgetSetupDraft(userId); return { status: 'rejected' }; }
    if (error || !meterId) return { status: 'uncertain' };
    const [, second] = setupReadings(draft.values, draft.today);
    const reading = second && await sendReading(client, userId, { requestId: draft.readingRequestId, displayValue: second.input, payload: { meter_id: meterId, date: second.date, value: second.value } });
    // An unconfirmed reading keeps its own draft, which "Ablesen" picks up.
    if (reading?.status === 'rejected') try { discardReadingDraft(userId, meterId); } catch { /* storage stays unavailable */ }
    forgetSetupDraft(userId);
    return { status: 'saved', meterId, readingSaved: !reading || reading.status === 'saved' };
  } catch { return { status: 'uncertain' }; }
}

import { redirect } from 'next/navigation';
import { AuthScreen } from '@/components/auth-screen';
import { RouteState } from '@/components/RouteState';
import { SettleYear } from '@/components/settle-year';
import { isMissingSession, isObjectId } from '@/lib/access';
import { loadMeterData } from '@/lib/contracts';
import { localToday } from '@/lib/meter-setup';
import { meterAddress } from '@/lib/meter-view';
import { isNewestPeriod, settlePeriod, settleStep } from '@/lib/settle-year';
import { createServerSupabaseClient } from '@/lib/supabase/server';

export default async function SettleYearPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ period?: string; start?: string }> }) {
  const supabase = await createServerSupabaseClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError && !isMissingSession(authError)) throw authError;
  if (!user) return <AuthScreen notice="Bitte melde dich an, um deine Abrechnung einzutragen." />;
  const { id } = await params;
  if (!isObjectId(id)) return <RouteState />;
  const { data: meter, error } = await supabase.from('meters').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!meter) return <RouteState />;
  const data = await loadMeterData(supabase, meter);
  const { period: asked, start } = await searchParams;
  const period = settlePeriod(data, asked);
  if (!period) return <RouteState title="Zeitraum nicht verfügbar" href={`/meter/${id}`} label="Zum aktuellen Zeitraum">Dieser Zeitraum wurde entfernt oder ist für diesen Zähler nicht zugänglich.</RouteState>;
  // Already settled and followed by a new year, or not over yet.
  const startNow = start === '1' && isNewestPeriod(period, data.contracts);
  if (!startNow && !settleStep(period, data.contracts, localToday())) redirect(meterAddress(id, 'overview', period.id));
  // Previews may share their database with the live app.
  return <SettleYear key={`${user.id}:${period.id}`} userId={user.id} meter={meter} data={data} period={period} startNow={startNow} isPreview={process.env.VERCEL_ENV === 'preview'} />;
}

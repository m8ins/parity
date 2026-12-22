import { redirect } from 'next/navigation';
import { AuthScreen } from '@/components/auth-screen';
import { ReadingList } from '@/components/reading-list';
import { isMissingSession } from '@/lib/access';
import { loadMeters } from '@/lib/contracts';
import { meterAddress } from '@/lib/meter-view';
import { createServerSupabaseClient } from '@/lib/supabase/server';

export default async function ReadingPage({ searchParams }: { searchParams: Promise<{ meter?: string; period?: string }> }) {
  const supabase = await createServerSupabaseClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError && !isMissingSession(authError)) throw authError;
  if (!user) return <AuthScreen notice="Bitte melde dich an, um Zählerstände einzutragen." />;
  const { meters, data } = await loadMeters(supabase);
  if (!meters.length) redirect('/');
  const params = await searchParams;
  // Opened from a meter, the way back leads to its readings and the same billing year.
  const meter = meters.find(item => item.id === params.meter);
  const period = meter && data[meter.id].contracts.find(item => item.id === params.period);
  const back = meter && meterAddress(meter.id, 'readings', period?.id);
  return <ReadingList key={user.id} userId={user.id} meters={meters} data={data} initialMeterId={meter?.id} back={back} />;
}

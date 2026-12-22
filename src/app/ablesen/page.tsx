import { redirect } from 'next/navigation';
import { AuthScreen } from '@/components/auth-screen';
import { ReadingList } from '@/components/reading-list';
import { isMissingSession } from '@/lib/access';
import { loadMeterData } from '@/lib/contracts';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import type { Meter } from '@/lib/types';

export default async function ReadingPage({ searchParams }: { searchParams: Promise<{ meter?: string }> }) {
  const supabase = await createServerSupabaseClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError && !isMissingSession(authError)) throw authError;
  if (!user) return <AuthScreen notice="Bitte melde dich an, um Zählerstände einzutragen." />;
  const { data, error } = await supabase.from('meters').select('*').order('created_at', { ascending: true });
  if (error) throw error;
  const meters = data as Meter[];
  if (!meters.length) redirect('/');
  const loaded = await Promise.all(meters.map(meter => loadMeterData(supabase, meter.id)));
  const { meter } = await searchParams;
  return <ReadingList key={user.id} userId={user.id} meters={meters} initialMeterId={meter}
    data={Object.fromEntries(meters.map((item, index) => [item.id, loaded[index]]))} />;
}

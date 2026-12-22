import { redirect } from 'next/navigation';
import { AuthScreen } from '@/components/auth-screen';
import { ReadingList } from '@/components/reading-list';
import { isMissingSession } from '@/lib/access';
import { loadMeters } from '@/lib/contracts';
import { createServerSupabaseClient } from '@/lib/supabase/server';

export default async function ReadingPage({ searchParams }: { searchParams: Promise<{ meter?: string }> }) {
  const supabase = await createServerSupabaseClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError && !isMissingSession(authError)) throw authError;
  if (!user) return <AuthScreen notice="Bitte melde dich an, um Zählerstände einzutragen." />;
  const { meters, data } = await loadMeters(supabase);
  if (!meters.length) redirect('/');
  const { meter } = await searchParams;
  return <ReadingList key={user.id} userId={user.id} meters={meters} data={data} initialMeterId={meter} />;
}

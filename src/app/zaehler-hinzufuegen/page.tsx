import { AuthScreen } from '@/components/auth-screen';
import { MeterSetup } from '@/components/meter-setup';
import { isMissingSession } from '@/lib/access';
import { createServerSupabaseClient } from '@/lib/supabase/server';

export default async function MeterSetupPage() {
  const supabase = await createServerSupabaseClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError && !isMissingSession(authError)) throw authError;
  if (!user) return <AuthScreen notice="Bitte melde dich an, um einen Zähler hinzuzufügen." />;
  // Previews may share their database with the live app.
  return <MeterSetup key={user.id} userId={user.id} isPreview={process.env.VERCEL_ENV === 'preview'} />;
}

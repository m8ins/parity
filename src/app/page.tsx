import { Dashboard } from "@/components/dashboard"
import { AuthScreen } from "@/components/auth-screen"
import { createServerSupabaseClient } from "@/lib/supabase/server"
import { isMissingSession } from "@/lib/access"
import { loadMeters } from "@/lib/contracts"

export default async function Home() {
  const supabase = await createServerSupabaseClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError && !isMissingSession(authError)) throw authError

  if (!user) {
    return <AuthScreen notice="Bitte melde dich an, um deine Zähler zu öffnen." />
  }

  const { meters, data } = await loadMeters(supabase)

  return (
    <div className="min-h-screen bg-background">
      <Dashboard key={user.id} user={user} initialMeters={meters} initialData={data} />
    </div>
  )
}

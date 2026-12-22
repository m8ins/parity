import type { Metadata } from "next";
import { headers } from "next/headers";
import { isMissingSession } from "@/lib/access";
import { AccountBoundary } from "@/components/AccountBoundary";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { Header } from "@/components/header";
import { LocaleProvider } from "@/lib/locale";
import "./globals.css";
import { InteractionMode } from "@/components/ui/interaction-mode";

export const metadata: Metadata = {
  title: "Parity",
  description: "Strom- und Gasverbrauch verstehen und Zählerstände erfassen.",
};

/** First locale from the Accept-Language header, validated; falls back to en-US. */
function pickLocale(acceptLanguage: string | null): string {
  const first = acceptLanguage?.split(",")[0]?.trim();
  if (!first) return "en-US";
  try {
    Intl.getCanonicalLocales(first);
    return first;
  } catch {
    return "en-US";
  }
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const supabase = await createServerSupabaseClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  const accountId = authError && !isMissingSession(authError) ? undefined : user?.id ?? null;
  // Unknown counts as "has meters": the button must not vanish on a failed count.
  const { count, error: countError } = user
    ? await supabase.from("meters").select("id", { count: "exact", head: true }) : { count: 0, error: null };
  const hasMeters = Boolean(countError) || Boolean(count);
  const locale = pickLocale((await headers()).get("accept-language"));

  return (
    <html lang="de" suppressHydrationWarning>
      <body
        className="antialiased"
        suppressHydrationWarning
      >
        <LocaleProvider locale={locale}>
          <InteractionMode />
          <AccountBoundary initialUserId={accountId} previewEnabled={process.env.NODE_ENV === "development" && process.env.PARITY_DESIGN_PREVIEW === "1"}>
            <Header hasMeters={hasMeters} />
            {children}
          </AccountBoundary>
        </LocaleProvider>
      </body>
    </html>
  );
}

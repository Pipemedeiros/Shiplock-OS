import { redirect } from "next/navigation";
import { getSupabaseServer } from "@/lib/supabaseServer";
import { mfaDecision } from "@/lib/mfa";
import { TerminalSetup, type GithubReturn } from "@/components/v3/TerminalSetup";

export const metadata = {
  title: "Get started",
  robots: { index: false, follow: false },
};

/**
 * Onboarding is `npx shiplock init` (Felipe 2026-12-02): the terminal reads the
 * repository from git and selects it (app/api/cli/repository). There is no
 * picker here. GitHub's App install returns to this page with ?github=, and the
 * page sends the customer back to the terminal.
 */
export default async function Onboarding({ searchParams }: { searchParams: Promise<{ github?: string }> }) {
  const supabase = await getSupabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/auth?next=/onboarding");
  // Two-step sign-in (lib/mfa.ts), like every signed-in page. getUser's factors
  // are the auth server's answer; an unreadable level fails closed.
  const { data: claimData, error: claimError } = await supabase.auth.getClaims();
  if (mfaDecision(claimError ? undefined : claimData?.claims?.aal, user.factors ?? []) !== "ok") redirect("/auth/mfa?next=/onboarding");

  const { github } = await searchParams;
  const known: GithubReturn[] = ["connected", "permissions", "error"];
  return <TerminalSetup github={known.includes(github as GithubReturn) ? (github as GithubReturn) : null} />;
}

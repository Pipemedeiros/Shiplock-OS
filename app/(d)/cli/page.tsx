import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSupabaseServer } from "@/lib/supabaseServer";
import { checkMfa } from "@/lib/mfa";
import { CliApprove } from "@/components/v3/CliApprove";

export const metadata: Metadata = { title: "Sign in your terminal", robots: { index: false, follow: false } };

/**
 * Where `shiplock init` sends the customer (migration 115). Signed in, past
 * two-step sign-in when the account has it, then the typed code approves
 * one terminal. A new account lands here too, so this skips the dashboard's
 * onboarding redirect.
 */
export default async function CliPage() {
  const { data, error } = await (await getSupabaseServer()).auth.getClaims();
  const claims = error ? null : data?.claims;
  if (!claims?.sub) redirect("/auth?next=%2Fcli");
  if ((await checkMfa(claims.sub, claims.aal)) !== "ok") redirect("/auth/mfa?next=%2Fcli");
  return (
    <main className="v3" style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: "64px 16px" }}>
      <CliApprove />
    </main>
  );
}

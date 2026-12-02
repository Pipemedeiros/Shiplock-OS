import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSupabaseServer } from "@/lib/supabaseServer";
import { checkMfa } from "@/lib/mfa";
import { CHALLENGE } from "@/lib/cliLogin";
import { CliApprove } from "@/components/v3/CliApprove";

export const metadata: Metadata = { title: "Authorize ShipLock CLI", robots: { index: false, follow: false } };

type Params = { challenge?: string; state?: string; port?: string; client?: string };
const one = (v: unknown) => (typeof v === "string" ? v : undefined);

/**
 * Where `shiplock init` opens the browser (migration 116). Signed in, past
 * two-step sign-in when the account has it, then Authorize. The link
 * carries the CLI's PKCE challenge, its state, and the loopback port to
 * return to; it never carries a code. A new account lands here too, so this
 * skips the dashboard's onboarding redirect.
 */
export default async function CliPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const { data, error } = await (await getSupabaseServer()).auth.getClaims();
  const claims = error ? null : data?.claims;
  const here = `/cli?${new URLSearchParams(Object.entries(params).filter(([, v]) => typeof v === "string") as [string, string][])}`;
  if (!claims?.sub) redirect(`/auth?next=${encodeURIComponent(here)}`);
  if ((await checkMfa(claims.sub, claims.aal)) !== "ok") redirect(`/auth/mfa?next=${encodeURIComponent(here)}`);

  const challenge = one(params.challenge);
  const state = one(params.state);
  const port = Number(one(params.port));
  const client = (one(params.client) ?? "").trim().slice(0, 60) || "a terminal";
  return (
    <main className="v3" style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: "64px 16px" }}>
      <CliApprove
        challenge={challenge && CHALLENGE.test(challenge) ? challenge : null}
        state={state && /^[A-Za-z0-9_-]{16,64}$/.test(state) ? state : null}
        port={Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : null}
        client={client} />
    </main>
  );
}

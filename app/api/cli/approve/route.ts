import { NextResponse } from "next/server";
import { z } from "zod";
import { requireProUser } from "@/lib/deep/proGate";
import { getSupabaseAdmin } from "@/lib/supabase";
import { crossSiteRefusal } from "@/lib/security/sameOrigin";
import { CHALLENGE, hashCode, newCode } from "@/lib/cliLogin";

/**
 * The customer clicked Authorize on shiplock.dev/cli (migration 116).
 * Cookie session on ShipLock's own page, same origin, two-step sign-in when
 * the account has it; a token, and so an agent, can never authorize. Returns
 * a one-time code bound to the terminal's PKCE challenge; only its hash is
 * stored, and only that terminal's verifier can redeem it.
 */
const Body = z.strictObject({ challenge: z.string().regex(CHALLENGE), client: z.string().trim().min(1).max(60) });
const noStore = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  const refused = crossSiteRefusal(request);
  if (refused) return refused;
  const user = await requireProUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  let input;
  try { input = Body.parse(await request.json()); }
  catch { return NextResponse.json({ error: "This sign-in link is incomplete. Run the command again." }, { status: 400 }); }
  const code = newCode();
  const { error } = await getSupabaseAdmin().rpc("issue_cli_code", {
    p_user: user.userId, p_code_hash: hashCode(code), p_challenge: input.challenge, p_client: input.client,
  });
  if (error) {
    if (/too many open sign-ins/.test(error.message)) {
      return NextResponse.json({ error: "Too many sign-ins are waiting. Wait five minutes, then run the command again." }, { status: 429 });
    }
    return NextResponse.json({ error: "Try again in a moment." }, { status: 503 });
  }
  return NextResponse.json({ code }, { headers: noStore });
}

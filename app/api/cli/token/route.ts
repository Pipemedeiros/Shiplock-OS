import { NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/supabase";
import { generateToken } from "@/lib/apiTokens";
import { challengeFor, CODE, hashCode, VERIFIER } from "@/lib/cliLogin";

/**
 * The CLI exchanges its one-time code and PKCE verifier for one ordinary API
 * token (migration 116): hash stored, raw returned once, the same 10-token
 * cap. No session: the verifier is the proof this is the terminal that
 * started the sign-in.
 */
const Body = z.strictObject({ code: z.string().regex(CODE), verifier: z.string().regex(VERIFIER) });
const Redeemed = z.array(z.object({ user_id: z.string(), client_name: z.string() }));
const noStore = { "Cache-Control": "no-store" };

export async function POST(request: Request) {
  let input;
  try { input = Body.parse(await request.json()); }
  catch { return NextResponse.json({ error: "Invalid request." }, { status: 400, headers: noStore }); }
  const admin = getSupabaseAdmin();
  const { data, error } = await admin.rpc("redeem_cli_code", { p_code_hash: hashCode(input.code), p_challenge: challengeFor(input.verifier) });
  const redeemed = Redeemed.safeParse(data);
  if (error || !redeemed.success) return NextResponse.json({ error: "Try again in a moment." }, { status: 503, headers: noStore });
  const row = redeemed.data[0];
  if (!row) {
    return NextResponse.json({ error: "This sign-in expired or was already used. Run the command again." }, { status: 400, headers: noStore });
  }
  const { raw, hash } = generateToken();
  const { error: insertError } = await admin.from("api_tokens").insert({
    user_id: row.user_id, token_hash: hash, name: `CLI: ${row.client_name}`.slice(0, 60),
  });
  if (insertError) {
    if (/token limit reached/.test(insertError.message)) {
      return NextResponse.json({ error: "This account already has ten tokens. Revoke one in Settings, then run the command again." }, { status: 409, headers: noStore });
    }
    return NextResponse.json({ error: "Could not create a token. Run the command again." }, { status: 503, headers: noStore });
  }
  return NextResponse.json({ token: raw }, { headers: noStore });
}

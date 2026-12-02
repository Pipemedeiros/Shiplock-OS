import { NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/supabase";
import { generateToken } from "@/lib/apiTokens";
import { DEVICE_CODE, hashDeviceCode } from "@/lib/cliLogin";

/**
 * The CLI's poll. Pending until the customer approves on shiplock.dev/cli;
 * then the approval is claimed exactly once and one ordinary API token is
 * minted (hash stored, raw returned once, the same 10-token cap).
 */
const Body = z.strictObject({ deviceCode: z.string().regex(DEVICE_CODE) });
const noStore = { "Cache-Control": "no-store" };
const Claim = z.array(z.object({ status: z.enum(["pending", "approved", "unavailable"]), user_id: z.string().nullable(), client_name: z.string().nullable() })).length(1);

export async function POST(request: Request) {
  let input;
  try { input = Body.parse(await request.json()); }
  catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }
  const admin = getSupabaseAdmin();
  const { data, error } = await admin.rpc("claim_cli_login", { p_device_hash: hashDeviceCode(input.deviceCode) });
  const claim = Claim.safeParse(data);
  if (error || !claim.success) return NextResponse.json({ error: "Try again in a moment." }, { status: 503, headers: noStore });
  const row = claim.data[0];
  if (row.status === "pending") return NextResponse.json({ status: "pending" }, { status: 202, headers: noStore });
  if (row.status === "unavailable" || !row.user_id) {
    return NextResponse.json({ error: "This sign-in expired or was already used. Run the command again." }, { status: 410, headers: noStore });
  }
  const { raw, hash } = generateToken();
  const { error: insertError } = await admin.from("api_tokens").insert({
    user_id: row.user_id, token_hash: hash, name: `CLI: ${row.client_name ?? "A terminal"}`.slice(0, 60),
  });
  if (insertError) {
    if (/token limit reached/.test(insertError.message)) {
      return NextResponse.json({ error: "This account already has ten tokens. Revoke one in Settings, then run the command again." }, { status: 409, headers: noStore });
    }
    return NextResponse.json({ error: "Could not create a token. Run the command again." }, { status: 503, headers: noStore });
  }
  return NextResponse.json({ token: raw }, { headers: noStore });
}

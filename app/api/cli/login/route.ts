import { NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/supabase";
import { hashDeviceCode, LOGIN_SECONDS, newDeviceCode, newUserCode, POLL_SECONDS } from "@/lib/cliLogin";

/**
 * Starts a terminal sign-in (migration 115). No session: the CLI gets a
 * device secret to poll with and a code for the customer to type on
 * shiplock.dev/cli. Only the secret's hash is stored.
 */
const Body = z.strictObject({ client: z.string().trim().min(1).max(60).optional() });
const noStore = { headers: { "Cache-Control": "no-store" } };

export async function POST(request: Request) {
  let input;
  try { input = Body.parse(await request.json()); }
  catch { return NextResponse.json({ error: "Invalid request." }, { status: 400 }); }
  const client = input.client ?? "A terminal";
  for (let attempt = 0; attempt < 3; attempt++) {
    const deviceCode = newDeviceCode();
    const userCode = newUserCode();
    const { error } = await getSupabaseAdmin().rpc("start_cli_login", {
      p_device_hash: hashDeviceCode(deviceCode), p_user_code: userCode, p_client: client,
    });
    if (!error) {
      const origin = (process.env.NEXT_PUBLIC_APP_URL || "https://shiplock.dev").replace(/\/+$/, "");
      return NextResponse.json({ deviceCode, userCode, verificationUrl: `${origin}/cli`, interval: POLL_SECONDS, expiresIn: LOGIN_SECONDS }, noStore);
    }
    if (!/duplicate key|unique/i.test(error.message)) break;
  }
  return NextResponse.json({ error: "ShipLock is busy. Try again in a minute." }, { status: 503 });
}

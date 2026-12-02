import { NextResponse } from "next/server";
import { z } from "zod";
import { requireProUser } from "@/lib/deep/proGate";
import { getSupabaseAdmin } from "@/lib/supabase";
import { crossSiteRefusal } from "@/lib/security/sameOrigin";
import { normalizeUserCode, USER_CODE } from "@/lib/cliLogin";

/**
 * The customer approves a terminal sign-in by the code they typed (115).
 * Cookie session on ShipLock's own page, same origin, two-step sign-in when
 * the account has it. A token, and so an agent, can never approve.
 */
const Body = z.strictObject({ userCode: z.string().max(20).transform(normalizeUserCode).pipe(z.string().regex(USER_CODE)) });

export async function POST(request: Request) {
  const refused = crossSiteRefusal(request);
  if (refused) return refused;
  const user = await requireProUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  let input;
  try { input = Body.parse(await request.json()); }
  catch { return NextResponse.json({ error: "That code has eight letters and numbers, like ABCD-2345." }, { status: 400 }); }
  const { data, error } = await getSupabaseAdmin().rpc("approve_cli_login", { p_user: user.userId, p_user_code: input.userCode });
  if (error) {
    if (/login unavailable/.test(error.message)) {
      return NextResponse.json({ error: "No terminal is waiting with that code. Check it, or run the command again." }, { status: 404 });
    }
    return NextResponse.json({ error: "Try again in a moment." }, { status: 503 });
  }
  return NextResponse.json({ client: typeof data === "string" ? data : "A terminal" });
}

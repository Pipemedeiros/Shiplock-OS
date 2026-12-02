import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const requireProUser = vi.fn();
vi.mock("@/lib/supabase", () => ({ getSupabaseAdmin: () => ({ rpc }) }));
vi.mock("@/lib/deep/proGate", () => ({ requireProUser }));

const { POST } = await import("./route");
const send = (body: unknown, origin: string | null = "https://shiplock.dev") => POST(new Request("https://shiplock.dev/api/cli/approve", {
  method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify(body),
}));

beforeEach(() => {
  rpc.mockReset();
  requireProUser.mockReset().mockResolvedValue({ userId: "u1", email: null });
});

describe("POST /api/cli/approve", () => {
  it("approves the typed code for the signed-in user and names the terminal", async () => {
    rpc.mockResolvedValue({ data: "Felipe's laptop", error: null });
    const res = await send({ userCode: "abcd-2345" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ client: "Felipe's laptop" });
    expect(rpc).toHaveBeenCalledWith("approve_cli_login", { p_user: "u1", p_user_code: "ABCD2345" });
  });

  it("refuses a cross-site request before reading the session", async () => {
    expect((await send({ userCode: "ABCD2345" }, "https://evil.example")).status).toBe(403);
    expect(requireProUser).not.toHaveBeenCalled();
  });

  it("needs a signed-in user who passed two-step sign-in", async () => {
    requireProUser.mockResolvedValue(null);
    expect((await send({ userCode: "ABCD2345" })).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("says a wrong, used or expired code is unavailable, and refuses a malformed one", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "login unavailable" } });
    expect((await send({ userCode: "ABCD2345" })).status).toBe(404);
    expect((await send({ userCode: "ABCD0OI1" })).status).toBe(400);
  });
});

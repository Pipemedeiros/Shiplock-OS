import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const requireProUser = vi.fn();
vi.mock("@/lib/supabase", () => ({ getSupabaseAdmin: () => ({ rpc }) }));
vi.mock("@/lib/deep/proGate", () => ({ requireProUser }));

const { POST } = await import("./route");
const { hashCode } = await import("@/lib/cliLogin");
const challenge = "A".repeat(43);
const send = (body: unknown, origin: string | null = "https://shiplock.dev") => POST(new Request("https://shiplock.dev/api/cli/approve", {
  method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify(body),
}));

beforeEach(() => {
  rpc.mockReset();
  requireProUser.mockReset().mockResolvedValue({ userId: "u1", email: null });
});

describe("POST /api/cli/approve", () => {
  it("issues a one-time code bound to the terminal's challenge, storing only its hash", async () => {
    rpc.mockResolvedValue({ error: null });
    const res = await send({ challenge, client: "Felipe's laptop" });
    expect(res.status).toBe(200);
    const { code } = await res.json();
    expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(rpc).toHaveBeenCalledWith("issue_cli_code", { p_user: "u1", p_code_hash: hashCode(code), p_challenge: challenge, p_client: "Felipe's laptop" });
    expect(JSON.stringify(rpc.mock.calls)).not.toContain(code);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("refuses a cross-site request before reading the session", async () => {
    expect((await send({ challenge, client: "x" }, "https://evil.example")).status).toBe(403);
    expect(requireProUser).not.toHaveBeenCalled();
  });

  it("needs a signed-in user who passed two-step sign-in", async () => {
    requireProUser.mockResolvedValue(null);
    expect((await send({ challenge, client: "x" })).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses a malformed challenge and says when too many sign-ins are open", async () => {
    expect((await send({ challenge: "short", client: "x" })).status).toBe(400);
    rpc.mockResolvedValue({ error: { message: "too many open sign-ins" } });
    expect((await send({ challenge, client: "x" })).status).toBe(429);
  });
});

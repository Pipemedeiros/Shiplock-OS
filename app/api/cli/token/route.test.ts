import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const insert = vi.fn();
vi.mock("@/lib/supabase", () => ({ getSupabaseAdmin: () => ({ rpc, from: () => ({ insert }) }) }));

const { POST } = await import("./route");
const { challengeFor, hashCode } = await import("@/lib/cliLogin");

const code = "C".repeat(43);
const verifier = "v".repeat(64);
const send = (body: unknown) => POST(new Request("https://shiplock.dev/api/cli/token", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => { rpc.mockReset(); insert.mockReset(); });

describe("POST /api/cli/token", () => {
  it("redeems the code only with the PKCE verifier's challenge and mints one token, storing its hash", async () => {
    rpc.mockResolvedValue({ data: [{ user_id: "u1", client_name: "Felipe's laptop" }], error: null });
    insert.mockResolvedValue({ error: null });
    const res = await send({ code, verifier });
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("redeem_cli_code", { p_code_hash: hashCode(code), p_challenge: challengeFor(verifier) });
    const { token } = await res.json();
    expect(token).toMatch(/^shiplock_pat_/);
    const row = insert.mock.calls[0][0];
    expect(row).toMatchObject({ user_id: "u1", name: "CLI: Felipe's laptop" });
    expect(JSON.stringify(row)).not.toContain(token);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("refuses a used, expired or mismatched code without minting", async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    const res = await send({ code, verifier });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/expired or was already used/);
    expect(insert).not.toHaveBeenCalled();
  });

  it("says so when the account already has ten tokens", async () => {
    rpc.mockResolvedValue({ data: [{ user_id: "u1", client_name: "x" }], error: null });
    insert.mockResolvedValue({ error: { message: "token limit reached" } });
    const res = await send({ code, verifier });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/ten tokens/i);
  });

  it("refuses a malformed code or verifier before any lookup", async () => {
    expect((await send({ code: "short", verifier })).status).toBe(400);
    expect((await send({ code, verifier: "too-short" })).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
});

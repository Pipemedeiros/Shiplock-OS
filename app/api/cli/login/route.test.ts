import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const insert = vi.fn();
vi.mock("@/lib/supabase", () => ({ getSupabaseAdmin: () => ({ rpc, from: () => ({ insert }) }) }));

const { POST: start } = await import("./route");
const { POST: poll } = await import("./poll/route");
const { USER_CODE, hashDeviceCode } = await import("@/lib/cliLogin");

const req = (url: string, body: unknown) => new Request(`https://shiplock.dev${url}`, { method: "POST", body: JSON.stringify(body) });

beforeEach(() => { rpc.mockReset(); insert.mockReset(); });

describe("POST /api/cli/login (start)", () => {
  it("stores only the device secret's hash and returns the secret, a typed code and where to type it", async () => {
    rpc.mockResolvedValue({ error: null });
    const res = await start(req("/api/cli/login", { client: "Felipe's laptop" }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.userCode).toMatch(USER_CODE);
    expect(body.deviceCode).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body).toMatchObject({ verificationUrl: "https://shiplock.dev/cli", interval: 5, expiresIn: 600 });
    expect(rpc).toHaveBeenCalledWith("start_cli_login", { p_device_hash: hashDeviceCode(body.deviceCode), p_user_code: body.userCode, p_client: "Felipe's laptop" });
    expect(JSON.stringify(rpc.mock.calls)).not.toContain(body.deviceCode);
    expect(body.verificationUrl).not.toContain(body.userCode); // typed, never prefilled
  });

  it("names an unnamed terminal, retries a code collision, and says busy when full", async () => {
    rpc.mockResolvedValueOnce({ error: { message: "duplicate key value violates unique constraint" } }).mockResolvedValueOnce({ error: null });
    expect((await start(req("/api/cli/login", {}))).status).toBe(200);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[1][1].p_client).toBe("A terminal");
    rpc.mockResolvedValue({ error: { message: "too many open logins" } });
    expect((await start(req("/api/cli/login", { client: "x" }))).status).toBe(503);
  });

  it("refuses a malformed request", async () => {
    expect((await start(req("/api/cli/login", { client: "x".repeat(61) }))).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("POST /api/cli/login/poll", () => {
  const deviceCode = "A".repeat(43);

  it("waits while pending and refuses an unknown or used login", async () => {
    rpc.mockResolvedValue({ data: [{ status: "pending", user_id: null, client_name: null }], error: null });
    const pending = await poll(req("/api/cli/login/poll", { deviceCode }));
    expect(pending.status).toBe(202);
    expect(await pending.json()).toEqual({ status: "pending" });
    expect(rpc).toHaveBeenCalledWith("claim_cli_login", { p_device_hash: hashDeviceCode(deviceCode) });
    rpc.mockResolvedValue({ data: [{ status: "unavailable", user_id: null, client_name: null }], error: null });
    expect((await poll(req("/api/cli/login/poll", { deviceCode }))).status).toBe(410);
    expect(insert).not.toHaveBeenCalled();
  });

  it("mints one ordinary API token on approval, storing only its hash", async () => {
    rpc.mockResolvedValue({ data: [{ status: "approved", user_id: "u1", client_name: "Felipe's laptop" }], error: null });
    insert.mockResolvedValue({ error: null });
    const res = await poll(req("/api/cli/login/poll", { deviceCode }));
    expect(res.status).toBe(200);
    const { token } = await res.json();
    expect(token).toMatch(/^shiplock_pat_/);
    const row = insert.mock.calls[0][0];
    expect(row).toMatchObject({ user_id: "u1", name: "CLI: Felipe's laptop" });
    expect(row.token_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(row)).not.toContain(token);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("says so when the account already has ten tokens", async () => {
    rpc.mockResolvedValue({ data: [{ status: "approved", user_id: "u1", client_name: "x" }], error: null });
    insert.mockResolvedValue({ error: { message: "token limit reached" } });
    const res = await poll(req("/api/cli/login/poll", { deviceCode }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/ten tokens/i);
  });

  it("refuses a malformed device code before any lookup", async () => {
    expect((await poll(req("/api/cli/login/poll", { deviceCode: "short" }))).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
});

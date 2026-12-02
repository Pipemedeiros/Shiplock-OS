import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.fn();
const profile = vi.fn();
const upsert = vi.fn();
const listRepos = vi.fn();
const enqueue = vi.fn();
vi.mock("@/lib/mcpAuth", () => ({ authMcp: auth }));
vi.mock("@/lib/deep/github", () => ({ getInstallationToken: async () => "inst-token", listRepos }));
vi.mock("@/lib/jobs/queue", () => ({ enqueueAuditJob: enqueue }));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://shiplock.dev", GITHUB_APP_SLUG: "shiplock" } }));
vi.mock("@/lib/supabase", () => ({
  getSupabaseAdmin: () => ({
    from: (table: string) => table === "user_profiles"
      ? { select: () => ({ eq: () => ({ single: profile }) }) }
      : { upsert: (row: unknown, opts: unknown) => ({ select: () => ({ single: () => upsert(row, opts) }) }) },
  }),
}));

const { POST } = await import("./route");
const send = (body: unknown) => POST(new NextRequest("https://shiplock.dev/api/cli/repository", {
  method: "POST", body: JSON.stringify(body), headers: { authorization: "Bearer shiplock_pat_x" } }));
const visible = { id: "42", fullName: "Acme/App", defaultBranch: "main", isPrivate: true };

beforeEach(() => {
  for (const f of [auth, profile, upsert, listRepos, enqueue]) f.mockReset();
  auth.mockResolvedValue({ userId: "11111111-1111-4111-8111-111111111111" });
});

describe("POST /api/cli/repository", () => {
  it("selects the repository git names, under GitHub's own spelling, and queues its first audit once", async () => {
    profile.mockResolvedValue({ data: { github_installation_id: 7 } });
    listRepos.mockResolvedValue([visible]);
    upsert.mockResolvedValue({ data: { id: "22222222-2222-4222-8222-222222222222", last_audit_at: null }, error: null });
    enqueue.mockResolvedValue({ run_id: "r1" });
    const res = await send({ repository: "acme/app" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ state: "selected", repository: "Acme/App" });
    expect(upsert.mock.calls[0][0]).toMatchObject({ full_name: "Acme/App", github_repo_id: 42, default_branch: "main", selected: true });
    expect(enqueue).toHaveBeenCalledWith("11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "cli:first:22222222-2222-4222-8222-222222222222");
  });

  it("does not queue another audit for a repository already audited", async () => {
    profile.mockResolvedValue({ data: { github_installation_id: 7 } });
    listRepos.mockResolvedValue([visible]);
    upsert.mockResolvedValue({ data: { id: "22222222-2222-4222-8222-222222222222", last_audit_at: "2026-12-01T00:00:00Z" }, error: null });
    expect((await send({ repository: "Acme/App" })).status).toBe(200);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("sends the terminal to the GitHub App install when the account has none, or the repository is not granted", async () => {
    profile.mockResolvedValue({ data: { github_installation_id: null } });
    const none = await (await send({ repository: "acme/app" })).json();
    expect(none).toEqual({ state: "install", url: "https://shiplock.dev/api/deep/github/connect" });

    profile.mockResolvedValue({ data: { github_installation_id: 7 } });
    listRepos.mockResolvedValue([{ ...visible, fullName: "acme/other" }]);
    const hidden = await (await send({ repository: "acme/app" })).json();
    expect(hidden.state).toBe("install");
    expect(upsert).not.toHaveBeenCalled();
  });

  it("refuses without a valid token, and refuses a malformed name before any lookup", async () => {
    auth.mockResolvedValue({ error: new Response(null, { status: 401 }) });
    expect((await send({ repository: "acme/app" })).status).toBe(401);
    auth.mockResolvedValue({ userId: "11111111-1111-4111-8111-111111111111" });
    expect((await send({ repository: "../etc" })).status).toBe(400);
    expect(profile).not.toHaveBeenCalled();
  });

  it("says GitHub could not be reached instead of asking for an install", async () => {
    profile.mockResolvedValue({ data: { github_installation_id: 7 } });
    listRepos.mockRejectedValue(new Error("network"));
    expect((await send({ repository: "acme/app" })).status).toBe(502);
  });
});

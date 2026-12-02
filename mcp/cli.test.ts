import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { githubRepository, mergeMcpConfig, readToken, saveToken, login, repositoryStatus } from "./cli.mjs";

const BASE = "https://shiplock.dev";
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe("githubRepository", () => {
  it("reads owner/name from the usual GitHub remote forms and nothing else", () => {
    expect(githubRepository("git@github.com:acme/app.git")).toBe("acme/app");
    expect(githubRepository("https://github.com/acme/app")).toBe("acme/app");
    expect(githubRepository("https://github.com/acme/my.app.git\n")).toBe("acme/my.app");
    expect(githubRepository("ssh://git@github.com/acme/app.git")).toBe("acme/app");
    expect(githubRepository("https://gitlab.com/acme/app.git")).toBeNull();
    expect(githubRepository("https://github.com.evil.example/acme/app")).toBeNull();
  });
});

describe("credentials", () => {
  it("stores the token outside the repository, readable only by the user, per ShipLock address", () => {
    const dir = mkdtempSync(join(tmpdir(), "shiplock-cli-"));
    expect(readToken(BASE, dir)).toBeNull();
    saveToken(BASE, "shiplock_pat_abc", dir);
    saveToken("http://localhost:3000", "shiplock_pat_dev", dir);
    expect(readToken(BASE, dir)).toBe("shiplock_pat_abc");
    expect(readToken("http://localhost:3000/", dir)).toBe("shiplock_pat_dev");
    const file = join(dir, "shiplock", "credentials.json");
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });
});

describe("mergeMcpConfig", () => {
  it("adds ShipLock without a token and keeps the other servers", () => {
    const merged = mergeMcpConfig(JSON.stringify({ mcpServers: { other: { command: "x" } } }));
    expect(merged.mcpServers.other).toEqual({ command: "x" });
    expect(merged.mcpServers.shiplock).toEqual({ command: "npx", args: ["-y", "shiplock", "mcp"] });
    expect(JSON.stringify(merged)).not.toMatch(/shiplock_pat_|TOKEN/);
    expect(mergeMcpConfig(null).mcpServers.shiplock.command).toBe("npx");
  });

  it("refuses to overwrite a file it cannot read as JSON", () => {
    expect(() => mergeMcpConfig("{ not json")).toThrow(/\.mcp\.json/);
  });
});

describe("login", () => {
  it("shows the code and the page, polls until approved, and returns the token", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(json(200, { deviceCode: "D".repeat(43), userCode: "ABCD2345", verificationUrl: `${BASE}/cli`, interval: 0, expiresIn: 600 }))
      .mockResolvedValueOnce(json(202, { status: "pending" }))
      .mockResolvedValueOnce(json(200, { token: "shiplock_pat_new" }));
    const say = vi.fn();
    const open = vi.fn();
    expect(await login({ base: BASE, client: "laptop", fetch, say, open })).toBe("shiplock_pat_new");
    expect(say.mock.calls.flat().join("\n")).toMatch(/ABCD-2345/);
    expect(open).toHaveBeenCalledWith(`${BASE}/cli`);
    expect(fetch.mock.calls[0][0]).toBe(`${BASE}/api/cli/login`);
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ deviceCode: "D".repeat(43) });
  });

  it("stops with the server's reason when the sign-in expires", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(json(200, { deviceCode: "D".repeat(43), userCode: "ABCD2345", verificationUrl: `${BASE}/cli`, interval: 0, expiresIn: 600 }))
      .mockResolvedValueOnce(json(410, { error: "This sign-in expired or was already used. Run the command again." }));
    await expect(login({ base: BASE, client: "laptop", fetch, say: () => {}, open: () => {} })).rejects.toThrow(/expired/);
  });
});

describe("repositoryStatus", () => {
  it("tells selected, not selected and a revoked token apart", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(json(200, { repository: "acme/app", loop: [{ stage: "Read", state: "done" }] }))
      .mockResolvedValueOnce(json(404, { error: "That repository is not selected in ShipLock." }))
      .mockResolvedValueOnce(json(401, { error: "Invalid token" }));
    expect((await repositoryStatus({ base: BASE, token: "t", repository: "acme/app", fetch })).state).toBe("selected");
    expect((await repositoryStatus({ base: BASE, token: "t", repository: "acme/app", fetch })).state).toBe("not_selected");
    expect((await repositoryStatus({ base: BASE, token: "t", repository: "acme/app", fetch })).state).toBe("signed_out");
    expect(fetch.mock.calls[0][0]).toBe(`${BASE}/api/mcp/context?repository=acme%2Fapp`);
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe("Bearer t");
  });
});

describe("the MCP server reads the saved token", () => {
  it("falls back to the credentials file when SHIPLOCK_TOKEN is unset", () => {
    const server = readFileSync(join(__dirname, "index.mjs"), "utf8");
    expect(server).toMatch(/process\.env\.SHIPLOCK_TOKEN \|\| readToken\(BASE\)/);
  });
});

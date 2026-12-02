import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { githubRepository, mergeMcpConfig, readToken, saveToken, login, repositoryStatus, selectRepository } from "./cli.mjs";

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
  const minted = () => vi.fn().mockResolvedValue(json(200, { token: "shiplock_pat_new" }));
  const linkOf = (open: ReturnType<typeof vi.fn>) => new URL(open.mock.calls[0][0]);
  const never = () => ({ promise: new Promise<string>(() => {}), cancel: () => {} });

  it("opens the consent page with a PKCE challenge, takes the code from the loopback callback, and redeems it with the verifier", async () => {
    const fetch = minted();
    const open = vi.fn();
    const pending = login({ base: BASE, client: "laptop", fetch, open, say: () => {}, ask: never, remote: false });
    await vi.waitFor(() => expect(open).toHaveBeenCalled());
    const link = linkOf(open);
    expect(`${link.origin}${link.pathname}`).toBe(`${BASE}/cli`);
    expect(link.searchParams.get("client")).toBe("laptop");
    expect(link.searchParams.get("challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(link.searchParams.has("code")).toBe(false);
    const port = link.searchParams.get("port"), state = link.searchParams.get("state");
    // A callback with the wrong state is ignored.
    expect((await globalThis.fetch(`http://127.0.0.1:${port}/callback?code=x&state=wrong`)).status).toBe(400);
    const page = await globalThis.fetch(`http://127.0.0.1:${port}/callback?code=${"c".repeat(43)}&state=${state}`);
    expect(await page.text()).toMatch(/return to your terminal/);
    expect(await pending).toBe("shiplock_pat_new");
    const sent = JSON.parse(fetch.mock.calls[0][1].body);
    expect(fetch.mock.calls[0][0]).toBe(`${BASE}/api/cli/token`);
    expect(sent.code).toBe("c".repeat(43));
    expect(createHash("sha256").update(sent.verifier).digest("base64url")).toBe(link.searchParams.get("challenge"));
  });

  it("stops when the browser cancels", async () => {
    const open = vi.fn();
    const pending = login({ base: BASE, client: "laptop", fetch: minted(), open, say: () => {}, ask: never, remote: false });
    await vi.waitFor(() => expect(open).toHaveBeenCalled());
    const link = linkOf(open);
    const outcome = expect(pending).rejects.toThrow(/cancelled/);
    await globalThis.fetch(`http://127.0.0.1:${link.searchParams.get("port")}/callback?error=access_denied&state=${link.searchParams.get("state")}`);
    await outcome;
  });

  it("over SSH prints the link without a port and takes a pasted code", async () => {
    const fetch = minted();
    const open = vi.fn();
    const said: string[] = [];
    const token = await login({ base: BASE, client: "box", fetch, open, say: (s: string) => said.push(s), remote: true,
      ask: () => ({ promise: Promise.resolve("p".repeat(43)), cancel: () => {} }) });
    expect(token).toBe("shiplock_pat_new");
    expect(open).not.toHaveBeenCalled();
    const link = said.join("\n").match(/https:\/\/shiplock\.dev\/cli\?\S+/)![0];
    expect(new URL(link).searchParams.has("port")).toBe(false);
    expect(JSON.parse(fetch.mock.calls[0][1].body).code).toBe("p".repeat(43));
  });

  it("stops with the server's reason when the code is refused", async () => {
    const fetch = vi.fn().mockResolvedValue(json(400, { error: "This sign-in expired or was already used. Run the command again." }));
    await expect(login({ base: BASE, client: "x", fetch, open: () => {}, say: () => {}, remote: true,
      ask: () => ({ promise: Promise.resolve("p".repeat(43)), cancel: () => {} }) })).rejects.toThrow(/expired/);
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

describe("selectRepository", () => {
  it("asks ShipLock to select the repository git names, and passes on GitHub's install link when needed", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(json(200, { state: "install", url: `${BASE}/api/deep/github/connect` }))
      .mockResolvedValueOnce(json(200, { state: "selected", repository: "Acme/App" }))
      .mockResolvedValueOnce(json(502, { error: "Could not reach GitHub. Try again in a moment." }));
    expect(await selectRepository({ base: BASE, token: "t", repository: "acme/app", fetch })).toEqual({ state: "install", url: `${BASE}/api/deep/github/connect` });
    expect(await selectRepository({ base: BASE, token: "t", repository: "acme/app", fetch })).toEqual({ state: "selected", repository: "Acme/App" });
    await expect(selectRepository({ base: BASE, token: "t", repository: "acme/app", fetch })).rejects.toThrow(/reach GitHub/);
    expect(fetch.mock.calls[0][0]).toBe(`${BASE}/api/cli/repository`);
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: "POST", headers: { Authorization: "Bearer t" } });
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ repository: "acme/app" });
  });

  it("never opens an install link that is not on ShipLock's own address", async () => {
    const fetch = vi.fn().mockResolvedValue(json(200, { state: "install", url: "https://evil.example/x" }));
    await expect(selectRepository({ base: BASE, token: "t", repository: "acme/app", fetch })).rejects.toThrow(/unexpected/);
  });
});

describe("the MCP server reads the saved token", () => {
  it("falls back to the credentials file when SHIPLOCK_TOKEN is unset", () => {
    const server = readFileSync(join(__dirname, "index.mjs"), "utf8");
    expect(server).toMatch(/process\.env\.SHIPLOCK_TOKEN \|\| readToken\(BASE\)/);
  });
});

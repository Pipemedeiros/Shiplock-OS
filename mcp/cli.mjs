#!/usr/bin/env node
// shiplock: the terminal entrance (Felipe 2026-12-02, onboarding happens in
// the terminal). `shiplock init` signs this terminal in the way Claude Code
// does (browser, Authorize, back to the terminal), checks the GitHub
// repository is connected, and adds ShipLock to the repository's .mcp.json
// so the coding agent can use it. The token is stored in the user's config
// directory with mode 600, never in the repository. ShipLock writes no code.
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_BASE = "https://shiplock.dev";
const trim = (url) => url.replace(/\/+$/, "");
const configDir = () => process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ShipLock's look in the terminal: v3 bronze for the accent, dim for the
// quiet parts. Plain text when piped or when NO_COLOR is set.
const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (open) => (s) => (tty ? `\x1b[${open}m${s}\x1b[0m` : s);
const bronze = paint("38;2;201;169;97");
const dim = paint("2");
const bold = paint("1");
const ok = (s) => `${bronze("✓")} ${s}`;

function banner() {
  const lines = [`${bronze("◆")} ${bold("Welcome to ShipLock")}`, "", dim("  Security checks your coding agent works"), dim("  through. ShipLock writes no code.")];
  const width = 44;
  // eslint-disable-next-line no-control-regex
  const pad = (s) => s + " ".repeat(Math.max(0, width - s.replace(/\x1b\[[0-9;]*m/g, "").length));
  return [bronze(`╭${"─".repeat(width + 2)}╮`), ...lines.map((l) => `${bronze("│")} ${pad(l)} ${bronze("│")}`), bronze(`╰${"─".repeat(width + 2)}╯`)].join("\n");
}

/** owner/name from a GitHub remote URL, or null for any other host. */
export function githubRepository(remote) {
  const m = /^(?:git@github\.com:|(?:https|ssh):\/\/(?:[^@/]+@)?github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(String(remote).trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

function credentialsFile(dir) { return join(dir ?? configDir(), "shiplock", "credentials.json"); }

function readCredentials(dir) {
  try { return JSON.parse(readFileSync(credentialsFile(dir), "utf8")); } catch { return {}; }
}

export function readToken(base, dir) {
  const token = readCredentials(dir)[trim(base)]?.token;
  return typeof token === "string" ? token : null;
}

export function saveToken(base, token, dir) {
  const file = credentialsFile(dir);
  mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
  const all = readCredentials(dir);
  all[trim(base)] = { token, savedAt: new Date().toISOString() };
  writeFileSync(file, JSON.stringify(all, null, 2) + "\n", { mode: 0o600 });
  chmodSync(file, 0o600);
}

export function forgetToken(base, dir) {
  const all = readCredentials(dir);
  if (!(trim(base) in all)) return false;
  delete all[trim(base)];
  writeFileSync(credentialsFile(dir), JSON.stringify(all, null, 2) + "\n", { mode: 0o600 });
  return true;
}

/** The repository's .mcp.json with ShipLock added. No token: the server reads it from the user's config. */
export function mergeMcpConfig(existing) {
  let config = {};
  if (existing != null) {
    try { config = JSON.parse(existing); } catch { throw new Error(".mcp.json is not valid JSON. Fix it, then run shiplock init again."); }
  }
  return { ...config, mcpServers: { ...(config.mcpServers ?? {}), shiplock: { command: "npx", args: ["-y", "shiplock", "mcp"] } } };
}

async function post(fetchImpl, url, body) {
  const res = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

const CODE = /^[A-Za-z0-9_-]{43}$/;
const SIGN_IN_MS = 10 * 60 * 1000;

const DONE_PAGE = `<!doctype html><meta charset="utf-8"><title>ShipLock</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0f1b2d;color:#dbe3ee;font:16px system-ui,sans-serif">
<p><span style="color:#c9a961">&#9670;</span> Signed in to ShipLock. You can close this tab and return to your terminal.</p></body>`;

/** The loopback listener the browser returns to (RFC 8252): 127.0.0.1, a
 * free port, one path, and only a callback carrying this sign-in's state. */
function listen(state) {
  return new Promise((ready, failed) => {
    let settle;
    const code = new Promise((resolve, reject) => { settle = { resolve, reject }; });
    code.catch(() => {});
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname !== "/callback" || url.searchParams.get("state") !== state) {
        res.writeHead(400, { "content-type": "text/plain" }).end("Not this sign-in.");
        return;
      }
      if (url.searchParams.get("error")) {
        res.writeHead(200, { "content-type": "text/plain" }).end("Cancelled. Nothing was authorized.");
        settle.reject(new Error("Sign-in was cancelled in the browser."));
        return;
      }
      const value = url.searchParams.get("code") ?? "";
      if (!CODE.test(value)) { res.writeHead(400, { "content-type": "text/plain" }).end("Invalid code."); return; }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(DONE_PAGE);
      settle.resolve(value);
    });
    server.on("error", failed);
    server.listen(0, "127.0.0.1", () => ready({ port: server.address().port, code, close: () => server.close() }));
  });
}

/** "Paste code here if prompted >", as Claude Code asks: the fallback when the
 * browser runs on another machine. Cancelled once the callback wins. */
export function askForCode() {
  if (!process.stdin.isTTY) return { promise: new Promise(() => {}), cancel: () => {} };
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const promise = new Promise((resolve) => {
    const prompt = () => rl.question(`${dim("Paste code here if prompted")} ${bronze(">")} `, (answer) => {
      const value = answer.trim();
      if (CODE.test(value)) resolve(value);
      else { if (value) console.log("That code is not complete. Copy it again from the browser."); prompt(); }
    });
    prompt();
  });
  return { promise, cancel: () => rl.close() };
}

/** A terminal over SSH cannot receive the browser's callback. */
function isRemote() { return Boolean(process.env.SSH_CONNECTION || process.env.SSH_TTY); }

/** Browser sign-in, the way Claude Code does it: OAuth's authorization code
 * with PKCE. The link carries only the S256 challenge; the code comes back to
 * a 127.0.0.1 listener, or is pasted; the verifier redeems it once. */
export async function login({ base, client, fetch: fetchImpl = fetch, say = console.log, open = openBrowser, ask = askForCode, remote = isRemote() }) {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(16).toString("base64url");
  const loopback = remote ? null : await listen(state).catch(() => null);
  const url = `${trim(base)}/cli?${new URLSearchParams({ challenge, state, client, ...(loopback ? { port: String(loopback.port) } : {}) })}`;
  if (loopback) {
    say(`${dim("Opening your browser to sign in...")}\n${dim("Browser didn't open? Use the URL below to sign in:")}\n\n${url}\n`);
    open(url);
  } else {
    say(`${dim("Open this URL in a browser to sign in, then paste the code it shows:")}\n\n${url}\n`);
  }
  const pasted = ask();
  let timer;
  try {
    const code = await Promise.race([
      ...(loopback ? [loopback.code] : []),
      pasted.promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("The sign-in expired. Run the command again.")), SIGN_IN_MS); }),
    ]);
    const res = await fetchImpl(`${trim(base)}/api/cli/token`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code, verifier }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status !== 200 || typeof body.token !== "string") throw new Error(body.error || `Sign-in failed (${res.status}).`);
    return body.token;
  } finally {
    clearTimeout(timer);
    pasted.cancel();
    loopback?.close();
  }
}

/** Whether ShipLock reads this repository, from the same context the agent gets. */
export async function repositoryStatus({ base, token, repository, fetch: fetchImpl = fetch }) {
  const res = await fetchImpl(`${trim(base)}/api/mcp/context?repository=${encodeURIComponent(repository)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await res.json().catch(() => ({}));
  if (res.status === 200) return { state: "selected", context: body };
  if (res.status === 401) return { state: "signed_out" };
  if (res.status === 404 || res.status === 400) return { state: "not_selected" };
  throw new Error(body.error || `ShipLock could not read the repository (${res.status}).`);
}

/** Select the repository git names (app/api/cli/repository). The server checks
 * the account's GitHub installation can read it; if not, it returns the App
 * install link, which must be on ShipLock's own address before it is opened. */
export async function selectRepository({ base, token, repository, fetch: fetchImpl = fetch }) {
  const res = await fetchImpl(`${trim(base)}/api/cli/repository`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ repository }),
  });
  const body = await res.json().catch(() => ({}));
  if (res.status !== 200) throw new Error(body.error || `ShipLock could not select the repository (${res.status}).`);
  if (body.state === "selected" && typeof body.repository === "string") return { state: "selected", repository: body.repository };
  if (body.state === "install" && typeof body.url === "string" && body.url.startsWith(`${trim(base)}/`)) return { state: "install", url: body.url };
  throw new Error("ShipLock sent an unexpected answer. Update with npx shiplock@latest init.");
}

export function openBrowser(url) {
  if (process.env.SHIPLOCK_NO_BROWSER) return;
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]]
    : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  try { spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref(); } catch { /* the URL is printed */ }
}

function git(args) {
  try { return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; }
}

async function signIn(base) {
  const token = await login({ base, client: hostname().slice(0, 60) || "A terminal" });
  saveToken(base, token);
  console.log(`\n${ok("Signed in")} ${dim("(token saved in your config directory, never in the repository)")}`);
  return token;
}

async function init(base) {
  const root = git(["rev-parse", "--show-toplevel"]);
  if (!root) throw new Error("Run shiplock init inside a git repository.");
  let repository = githubRepository(git(["remote", "get-url", "origin"]) ?? "");
  if (!repository) throw new Error("This repository has no GitHub remote named origin. ShipLock reads repositories through GitHub.");
  console.log(`${banner()}\n\n ${dim("Repository")} ${bold(repository)}\n`);

  let token = readToken(base);
  let status = token ? await repositoryStatus({ base, token, repository }) : { state: "signed_out" };
  if (status.state === "signed_out") {
    token = await signIn(base);
    status = await repositoryStatus({ base, token, repository });
  } else console.log(ok("Signed in"));

  if (status.state === "not_selected") {
    // The repository comes from git, never from a picker in the browser.
    let chosen = await selectRepository({ base, token, repository });
    if (chosen.state === "install") {
      console.log(`\n${bronze("◆")} Install the ShipLock GitHub App on ${bold(repository)} (read only). Opening GitHub...`);
      console.log(dim(`Browser didn't open? ${chosen.url}`));
      openBrowser(chosen.url);
      const deadline = Date.now() + 15 * 60 * 1000;
      while (chosen.state === "install" && Date.now() < deadline) {
        await sleep(5000);
        chosen = await selectRepository({ base, token, repository });
      }
      if (chosen.state !== "selected") throw new Error(`The GitHub App cannot read ${repository} yet. Install it on this repository, then run shiplock init again.`);
    }
    repository = chosen.repository;
    status = await repositoryStatus({ base, token, repository });
    if (status.state !== "selected") throw new Error(`ShipLock could not read ${repository} yet. Run shiplock init again in a minute.`);
  }
  console.log(ok(`${repository} connected`));

  const file = join(root, ".mcp.json");
  const merged = mergeMcpConfig(existsSync(file) ? readFileSync(file, "utf8") : null);
  writeFileSync(file, JSON.stringify(merged, null, 2) + "\n");
  console.log(`${ok("Added ShipLock to .mcp.json")} ${dim("(no token in it, safe to commit)")}`);

  const loop = status.context?.loop ?? [];
  if (loop.length) {
    console.log("");
    const wide = Math.max(...loop.map((stage) => stage.stage.length));
    for (const stage of loop) console.log(`  ${dim(stage.stage.padEnd(wide))}  ${stage.headline ?? stage.state}`);
  }
  console.log(`\n${bronze("◆")} Open your coding agent here and ask it to check ShipLock's findings.\n  ${dim("ShipLock checks every pull request.")}`);
}

const HELP = `shiplock: security checks your coding agent works through

  shiplock init      sign in, connect this repository, add ShipLock to .mcp.json
  shiplock login     sign this terminal in
  shiplock logout    forget this terminal's token
  shiplock mcp       run the MCP server for your agent (used by .mcp.json)

SHIPLOCK_URL changes the address (default ${DEFAULT_BASE}).`;

export async function main(argv) {
  const base = trim(process.env.SHIPLOCK_URL || DEFAULT_BASE);
  const command = argv[0] ?? "help";
  if (command === "init") return init(base);
  if (command === "login") { await signIn(base); return; }
  if (command === "logout") { console.log(forgetToken(base) ? "Signed out. Revoke the token in Settings to end it everywhere." : "Not signed in."); return; }
  if (command === "mcp") { await import("./index.mjs"); return; }
  console.log(HELP);
  if (command !== "help" && command !== "--help" && command !== "-h") process.exitCode = 1;
}

const invoked = process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) main(process.argv.slice(2)).catch((err) => { console.error(`\n${err instanceof Error ? err.message : err}`); process.exitCode = 1; });

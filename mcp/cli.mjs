#!/usr/bin/env node
// shiplock: the terminal entrance (Felipe 2026-12-02, onboarding happens in
// the terminal). `shiplock init` signs this terminal in, checks the GitHub
// repository is connected, and adds ShipLock to the repository's .mcp.json
// so the coding agent can use it. The token is stored in the user's config
// directory with mode 600, never in the repository. ShipLock writes no code.
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_BASE = "https://shiplock.dev";
const trim = (url) => url.replace(/\/+$/, "");
const configDir = () => process.env.XDG_CONFIG_HOME || join(homedir(), ".config");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

/** Device sign-in: show a code, the customer types it on shiplock.dev/cli, poll for the token. */
export async function login({ base, client, fetch: fetchImpl = fetch, say = console.log, open = openBrowser }) {
  const start = await post(fetchImpl, `${trim(base)}/api/cli/login`, { client });
  if (start.status !== 200) throw new Error(start.body.error || `ShipLock could not start a sign-in (${start.status}).`);
  const { deviceCode, userCode, verificationUrl, interval, expiresIn } = start.body;
  say(`\nOpen ${verificationUrl} and enter this code:\n\n    ${userCode.slice(0, 4)}-${userCode.slice(4)}\n`);
  say("Only you should enter it. Waiting for your approval...");
  open(verificationUrl);
  const deadline = Date.now() + expiresIn * 1000;
  while (Date.now() < deadline) {
    await sleep(interval * 1000);
    const poll = await post(fetchImpl, `${trim(base)}/api/cli/login/poll`, { deviceCode });
    if (poll.status === 202) continue;
    if (poll.status === 200 && typeof poll.body.token === "string") return poll.body.token;
    throw new Error(poll.body.error || `Sign-in failed (${poll.status}).`);
  }
  throw new Error("The sign-in expired. Run the command again.");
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

export function openBrowser(url) {
  if (process.env.SHIPLOCK_NO_BROWSER) return;
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]]
    : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  try { spawn(cmd, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref(); } catch { /* the URL is printed */ }
}

function git(args) {
  try { return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; }
}

async function init(base) {
  const root = git(["rev-parse", "--show-toplevel"]);
  if (!root) throw new Error("Run shiplock init inside a git repository.");
  const repository = githubRepository(git(["remote", "get-url", "origin"]) ?? "");
  if (!repository) throw new Error("This repository has no GitHub remote named origin. ShipLock reads repositories through GitHub.");
  console.log(`ShipLock for ${repository}\n`);

  let token = readToken(base);
  let status = token ? await repositoryStatus({ base, token, repository }) : { state: "signed_out" };
  if (status.state === "signed_out") {
    console.log("1. Sign in");
    token = await login({ base, client: hostname().slice(0, 60) || "A terminal" });
    saveToken(base, token);
    console.log("Signed in. The token is saved in your config directory, not in this repository.\n");
    status = await repositoryStatus({ base, token, repository });
  } else console.log("1. Sign in: already signed in.");

  if (status.state === "not_selected") {
    console.log(`2. Connect ${repository}`);
    console.log("Install the ShipLock GitHub App on it and select it. Opening ShipLock...");
    openBrowser(`${trim(base)}/onboarding`);
    const deadline = Date.now() + 15 * 60 * 1000;
    while (status.state === "not_selected" && Date.now() < deadline) {
      await sleep(5000);
      status = await repositoryStatus({ base, token, repository });
    }
    if (status.state !== "selected") throw new Error(`${repository} is not selected yet. Finish in the browser, then run shiplock init again.`);
    console.log("Connected.\n");
  } else console.log(`2. Connect ${repository}: connected.`);

  const file = join(root, ".mcp.json");
  const merged = mergeMcpConfig(existsSync(file) ? readFileSync(file, "utf8") : null);
  writeFileSync(file, JSON.stringify(merged, null, 2) + "\n");
  console.log("3. Agent: added ShipLock to .mcp.json (no token in it, safe to commit).");

  const loop = status.context?.loop ?? [];
  if (loop.length) {
    console.log("\nWhere ShipLock is:");
    for (const stage of loop) console.log(`  ${stage.stage}: ${stage.headline ?? stage.state}`);
  }
  console.log("\nNext: open your coding agent here and ask it to check ShipLock's findings. ShipLock checks every pull request.");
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
  if (command === "login") { saveToken(base, await login({ base, client: hostname().slice(0, 60) || "A terminal" })); console.log("Signed in."); return; }
  if (command === "logout") { console.log(forgetToken(base) ? "Signed out. Revoke the token in Settings to end it everywhere." : "Not signed in."); return; }
  if (command === "mcp") { await import("./index.mjs"); return; }
  console.log(HELP);
  if (command !== "help" && command !== "--help" && command !== "-h") process.exitCode = 1;
}

const invoked = process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) main(process.argv.slice(2)).catch((err) => { console.error(`\n${err instanceof Error ? err.message : err}`); process.exitCode = 1; });

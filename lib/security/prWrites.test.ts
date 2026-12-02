import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// AGENTS.md (Felipe 2026-12-02): ShipLock writes no code. It reads, checks and
// judges; the customer's agent writes every fix and opens its own pull
// request. The only GitHub write in product code is the PR check's own check
// run, sent through one writer in lib/deep/github.ts that refuses any other
// path. A new GitHub write, or a new caller of the check run, is reviewed
// here first.
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : sources(path);
    return /\.(ts|tsx|mjs)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}
const all = [...["lib", "app", "components", "mcp"].flatMap(sources), "proxy.ts"];
const read = (file: string) => readFileSync(file, "utf8");

describe("ShipLock writes nothing to a customer repository", () => {
  it("only the check-run writer sends a GitHub write", () => {
    // Every non-GET request goes through lib/deep/github.ts.
    const writing = all.filter((file) => /api\.github\.com/.test(read(file)) && /method:\s*["'`]?(POST|PUT|PATCH|DELETE)|"(POST|PUT|PATCH|DELETE)"/.test(read(file)));
    expect(writing).toEqual(["lib/deep/github.ts"]);
    const github = read("lib/deep/github.ts");
    // Its writer accepts check runs only, and only createCheckRun calls it.
    expect(github).toMatch(/if \(!\/\^\\\/repos\\\/\[\^\/\]\+\\\/\[\^\/\]\+\\\/check-runs\(\\\/\\d\+\)\?\$\/\.test\(path\)\) throw/);
    expect([...github.matchAll(/await ghWrite\(token, `([^`]+)`/g)].map((m) => m[1])).toEqual([
      "/repos/${fullName}/check-runs/${existing.id}", "/repos/${fullName}/check-runs",
    ]);
    // The other POSTs read: an installation token and the OSV advisory batch.
    expect([...github.matchAll(/fetch\(([^,]+),\s*\{\s*method: "POST"/g)].map((m) => m[1].trim())).toEqual([
      "`${API}/app/installations/${installationId}/access_tokens`", "\"https://api.osv.dev/v1/querybatch\"",
    ]);
  });

  it("no product code opens a branch, writes a file, opens a pull request or merges", () => {
    const writers = all.filter((file) => /\b(openPullRequest|createBranch|putFile|mergePullRequest)\s*\(|\/git\/refs["'`]|\/merges["'`]|pulls\.create|octokit/i.test(read(file)));
    expect(writers).toEqual([]);
  });

  it("only the PR check posts a check run", () => {
    const callers = all.filter((file) => file !== "lib/deep/github.ts" && /\bcreateCheckRun\s*\(/.test(read(file)));
    expect(callers).toEqual(["lib/agent/prCheck.ts"]);
  });

  // A grant of agent pull requests or a repair request would reopen the
  // write path; nothing in product code may call either database function.
  it("no product code grants agent pull requests or requests a repair", () => {
    const calling = (pattern: RegExp) => all.filter((file) => pattern.test(read(file)));
    expect(calling(/"grant_agent_prs"|"request_agent_repair_action"|"request_repair_action"/)).toEqual([]);
  });
});

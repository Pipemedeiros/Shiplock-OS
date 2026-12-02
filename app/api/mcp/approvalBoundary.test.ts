import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const authMcp = vi.fn();
const runMonitoringPass = vi.fn();

vi.mock("@/lib/mcpAuth", () => ({ authMcp }));
vi.mock("@/lib/monitoring/run", () => ({ runMonitoringPass }));

const { POST: scan } = await import("./scan/route");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(ts|tsx|mjs)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

describe("MCP approval boundary", () => {
  beforeEach(() => {
    authMcp.mockReset().mockResolvedValue({ userId: "user-1" });
    runMonitoringPass.mockReset().mockResolvedValue({ newFindingsCount: 0 });
  });

  it("does not run a monitoring scan from a PAT before durable admission exists", async () => {
    const response = await scan(new NextRequest("https://shiplock.dev/api/mcp/scan", { method: "POST" }));
    expect(response.status).toBe(403);
    expect(runMonitoringPass).not.toHaveBeenCalled();
  });

  // AGENTS.md (Felipe 2026-12-02): ShipLock writes no code. A token reaches
  // only reads, task polling, proposals and self-check reports; nothing an
  // agent sends over MCP can open a branch, a pull request or a repair job.
  it("exposes no MCP path that writes to a customer repository", () => {
    const files = [...sources("app/api/mcp"), ...sources("mcp"), "lib/mcpTools.ts"];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(/openPullRequest|createBranch|repairAction|repairWorker|@\/lib\/fixes\/(prRun|\w+Pr)\b|fix\/pr|pull_request"/);
    }
  });
});

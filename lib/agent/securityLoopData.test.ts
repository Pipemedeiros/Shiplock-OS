import { describe, expect, it } from "vitest";
import { loopInputOf, scopeToRepository } from "./securityLoopData";

// The loop's input is derived from the same rows the dashboard reads.
const run = (status: string, over: Record<string, unknown> = {}) => ({ id: status, status, fullName: "acme/app", trace: [], coverage: [],
  filesRead: 10, entriesFound: 4, tablesFound: 2, ...over }) as never;

describe("loop input", () => {
  it("reads the running audit's latest step and the last finished audit's numbers", () => {
    const input = loopInputOf({
      runs: [run("running", { trace: [{ time: "1s", label: "412 files read" }] }), run("complete", { coverage: [{}, {}] })],
      ai: { available: true, paused: null, checks: [{ state: "pending" }, { state: "pending" }, { state: "proposal" }, { state: "expired" }] as never },
      map: { routes: 4, exposed: 1 }, findings: [{ fixPrUrl: "u", repositoryId: "r1", file: "app/api/orders/[id]/route.ts", confirmed: true }, { fixPrUrl: null, repositoryId: "r2", file: "app/api/login/route.ts" }] as never,
      reviews: [{ verdict: "block" }, { verdict: "pass" }] as never, trafficSites: 1,
      hot: { r1: [{ file: "app/api/orders/[id]/route.ts" }, { file: "app/api/login/route.ts" }] },
      providers: { available: true, items: [{ state: "complete" }, { state: "never_read" }] as never },
    });
    expect(input.current).toEqual({ status: "running", step: "412 files read" });
    expect(input.finished).toEqual({ status: "complete", filesRead: 10, entries: 4, tables: 2, unread: 2 });
    expect(input.agent).toEqual({ available: true, paused: null, pending: 2, answered: 1 });
    expect(input.fix).toEqual({ open: 2, withPr: 1 });
    // A route under attack that the audit found an issue on, in the same
    // repository; the login route is hot in r1 but its issue is in r2.
    expect(input.watch).toEqual({ prChecks: 2, blockedPrs: 1, trafficSites: 1, hotRoutes: 2, hotWithIssue: 1, hotWithReview: 0, providersRead: 1, providersConnected: 2 });
  });

  it("has no finished audit and no map before the first audit", () => {
    const input = loopInputOf({ runs: [], ai: { available: false }, map: null, findings: [], reviews: [], trafficSites: 0, hot: {},
      providers: { available: false, items: [] } });
    expect(input.finished).toBeNull();
    expect(input.map).toBeNull();
    expect(input.agent.available).toBe(false);
  });

  it("counts a hot route whose only finding is a candidate as one to review, not an issue", () => {
    const input = loopInputOf({ runs: [], ai: { available: false }, map: null, reviews: [], trafficSites: 1,
      findings: [{ repositoryId: "r1", file: "a.ts", confirmed: false }] as never, hot: { r1: [{ file: "a.ts" }] },
      providers: { available: false, items: [] } });
    expect(input.watch).toMatchObject({ hotRoutes: 1, hotWithIssue: 0, hotWithReview: 1 });
  });
  it("scopes every per-repository row to one repository; an unaudited one reads as not audited", () => {
    const rows = {
      runs: [run("complete", { fullName: "acme/other" })],
      findings: [{ repositoryId: "r2", file: "a.ts" }, { repositoryId: "r1", file: "b.ts" }] as never,
      ai: { available: true, paused: null, checks: [{ state: "pending", repository: "acme/other" }, { state: "pending", repository: "acme/app" }] } as never,
      reviews: [{ verdict: "block", repository: "acme/other" }] as never,
      hot: { r1: [{ file: "b.ts" }], r2: [{ file: "a.ts" }] },
    };
    const scoped = scopeToRepository(rows, { id: "r1", fullName: "acme/app" });
    expect(scoped.runs).toEqual([]);
    expect(scoped.findings).toEqual([{ repositoryId: "r1", file: "b.ts" }]);
    expect(scoped.ai).toEqual({ available: true, paused: null, checks: [{ state: "pending", repository: "acme/app" }] });
    expect(scoped.reviews).toEqual([]);
    expect(scoped.hot).toEqual({ r1: [{ file: "b.ts" }] });
    const input = loopInputOf({ ...scoped, map: null, trafficSites: 0, providers: { available: false, items: [] } });
    expect(input.finished).toBeNull();
    expect(input.fix.open).toBe(1);
    expect(input.agent.pending).toBe(1);
    expect(input.watch.blockedPrs).toBe(0);
    expect(scopeToRepository({ ...rows, ai: { available: false } }, { id: "r1", fullName: "acme/app" }).ai).toEqual({ available: false });
  });
});

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AiChecks, aiStateLabel } from "./AiChecks";
import type { AiCheck } from "@/lib/intelligence/activity";

const check = (state: AiCheck["state"], extra: Partial<AiCheck> = {}): AiCheck => ({ taskId: state, repository: "acme/app",
  kind: "pr", pullRequest: 7, commit: "a".repeat(40), state, createdAt: "2026-09-23T10:00:00Z", expiresAt: "2026-09-23T20:00:00Z", answer: null, note: null, ...extra });

describe("AiChecks", () => {
  it("labels every unanswered state as not checked", () => {
    for (const state of ["pending", "expired", "withdrawn", "unavailable"] as const) {
      expect(aiStateLabel[state]).toMatch(/not checked/i);
    }
    expect(aiStateLabel.proposal).not.toMatch(/clean|secure|passed/i);
  });

  it("renders checks with their PR and states, and never says clean", () => {
    const html = renderToStaticMarkup(<AiChecks activity={{ available: true, paused: null,
      checks: [check("pending"), check("expired", { kind: "deep", pullRequest: null })] }} />);
    expect(html).toContain("#7");
    expect(html).toContain("Weekly deep scan");
    expect(html).toContain("Waiting for your AI");
    expect(html).not.toMatch(/clean|secure/i);
  });

  it("shows an answer's summary, cited lines, and proposed files as the AI's claim, not a verdict", () => {
    const html = renderToStaticMarkup(<AiChecks activity={{ available: true, paused: null, checks: [check("proposal", {
      answer: { summary: "Disable production source maps.", citations: [{ path: "next.config.ts", startLine: 2, endLine: 3 }],
        editedFiles: ["next.config.ts"] } })] }} />);
    expect(html).toContain("Disable production source maps.");
    expect(html).toContain("next.config.ts:2-3");
    expect(html).toContain("Proposed change to next.config.ts");
    expect(html).toContain("Your AI says");
    expect(html).not.toMatch(/clean|secure/i);
    // ShipLock writes no code: the agent applies it, no PR button here.
    expect(html).toContain("Your agent applies it");
    expect(html).not.toContain("Preview the pull request");
  });

  it("names audit reasoning and proof, and states what ShipLock checked instead of a proposed change (098)", () => {
    const html = renderToStaticMarkup(<AiChecks activity={{ available: true, paused: null, checks: [
      check("proposal", { kind: "audit", pullRequest: null, note: "2 attack paths passed ShipLock's checks and are being proven. 3 were discarded." }),
      check("pending", { taskId: "p", kind: "proof", pullRequest: null }),
    ] }} />);
    expect(html).toContain("Attack reasoning on an audit");
    expect(html).toContain("Proof of attack paths");
    expect(html).toContain("2 attack paths passed");
    expect(html).not.toContain("proposed a change");
    expect(html).toContain("Waiting for your AI");
    expect(html).not.toMatch(/clean|secure/i);
  });

  it("offers no pull request for a finding that needs your judgment", () => {
    const html = renderToStaticMarkup(<AiChecks activity={{ available: true, paused: null, checks: [check("needs_human", {
      answer: { summary: "Orders have no owner check.", citations: [{ path: "a.ts", startLine: 1, endLine: 1 }], editedFiles: [] } })] }} />);
    expect(html).not.toContain("Preview the pull request");
  });

  it("says why new checks are paused, and admits when it cannot read state", () => {
    expect(renderToStaticMarkup(<AiChecks activity={{ available: true, paused: "budget", checks: [] }} />))
      .toContain("monthly token limit");
    expect(renderToStaticMarkup(<AiChecks activity={{ available: true, paused: "not_connected", checks: [] }} />))
      .toContain("Settings");
    expect(renderToStaticMarkup(<AiChecks activity={{ available: false }} />)).toContain("could not load");
  });
});

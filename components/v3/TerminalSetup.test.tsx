import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TerminalSetup } from "./TerminalSetup";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("TerminalSetup (onboarding happens in the terminal)", () => {
  it("gives one command and no repository picker or credential field", () => {
    const html = renderToStaticMarkup(<TerminalSetup github={null} />);
    expect(text(html)).toMatch(/npx shiplock init/);
    expect(text(html)).toMatch(/reads the repository from git/);
    expect(html).not.toMatch(/<input|<select|type="checkbox"/);
    expect(html).not.toMatch(/api\/deep\/(supabase|postgres|vercel)/);
  });

  it("says ShipLock writes no code and never pushes to the default branch", () => {
    const t = text(renderToStaticMarkup(<TerminalSetup github={null} />));
    expect(t).toMatch(/never push to your default branch/i);
    expect(t).toMatch(/writes no code/);
  });

  it("after the GitHub install, sends the customer back to the terminal, and says what failed", () => {
    expect(text(renderToStaticMarkup(<TerminalSetup github="connected" />))).toMatch(/GitHub is connected\. Return to your terminal/);
    const missing = renderToStaticMarkup(<TerminalSetup github="permissions" />);
    expect(missing).toMatch(/role="alert"/);
    expect(text(missing)).toMatch(/permission/);
    expect(text(renderToStaticMarkup(<TerminalSetup github="error" />))).toMatch(/did not finish/);
  });

  it("keeps dashes out of its copy", () => {
    for (const g of [null, "connected", "permissions", "error"] as const)
      expect(text(renderToStaticMarkup(<TerminalSetup github={g} />))).not.toMatch(/[–—]| - /);
  });
});

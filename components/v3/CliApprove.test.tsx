import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CliApproveView, callbackUrl } from "./CliApprove";

type Props = Parameters<typeof CliApproveView>[0];
const view = (props: Partial<Props> = {}) => renderToStaticMarkup(
  <CliApproveView state="ready" client="Felipe's laptop" code={null} error={null} returning onAuthorize={() => {}} onCancel={() => {}} {...props} />);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("CliApproveView", () => {
  it("names the terminal, says what authorizing grants and what it cannot do", () => {
    const t = text(view());
    expect(t).toMatch(/ShipLock CLI on Felipe's laptop wants to use your account/);
    expect(t).toMatch(/read your findings/);
    expect(t).toMatch(/cannot change your code/);
    expect(t).toMatch(/Only authorize a sign-in you started/);
    expect(view()).toMatch(/<button[^>]*>Authorize<\/button>/);
    expect(view()).toMatch(/<button[^>]*>Cancel<\/button>/);
  });

  it("returns to the terminal by itself, and shows the code to paste if it does not", () => {
    const t = text(view({ state: "authorized", code: "abc_DEF-123" }));
    expect(t).toMatch(/Returning to your terminal/);
    expect(t).toMatch(/abc_DEF-123/);
    expect(t).toMatch(/Never send it to anyone/);
    const manual = text(view({ state: "authorized", code: "abc", returning: false }));
    expect(manual).toMatch(/Paste this code into your terminal/);
    expect(manual).not.toMatch(/Returning to your terminal/);
  });

  it("says when the link is incomplete, when it was cancelled, and shows errors as alerts", () => {
    expect(text(view({ state: "invalid" }))).toMatch(/npx shiplock init/);
    expect(text(view({ state: "cancelled" }))).toMatch(/Nothing was authorized/);
    expect(view({ error: "Try again in a moment." })).toMatch(/role="alert"[^>]*>Try again in a moment/);
  });

  it("wraps a long terminal name or code instead of scrolling sideways on a phone", () => {
    expect(view()).toMatch(/class="v3-card" style="[^"]*overflow-wrap:anywhere/);
  });

  it("keeps dashes out of its copy", () => {
    for (const s of ["ready", "authorized", "invalid", "cancelled"] as const)
      expect(text(view({ state: s, code: "x" }))).not.toMatch(/[–—]| - /);
  });
});

describe("callbackUrl", () => {
  it("only ever points at the terminal's own loopback port", () => {
    expect(callbackUrl(51234, "st", { code: "c" })).toBe("http://127.0.0.1:51234/callback?code=c&state=st");
    expect(callbackUrl(51234, "st", { error: "access_denied" })).toBe("http://127.0.0.1:51234/callback?error=access_denied&state=st");
  });
});

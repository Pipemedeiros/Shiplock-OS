import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CliApproveView } from "./CliApprove";

const view = (props: Partial<Parameters<typeof CliApproveView>[0]> = {}) => renderToStaticMarkup(
  <CliApproveView state="ready" code="" error={null} client={null} onCode={() => {}} onSubmit={() => {}} {...props} />);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

describe("CliApproveView", () => {
  it("asks for the code shown in the terminal, with a labelled field, and says what approving grants", () => {
    const html = view();
    expect(html).toMatch(/<label[^>]*for="cli-code"/);
    expect(html).toMatch(/id="cli-code"[^>]*autoComplete="off"/);
    expect(text(html)).toMatch(/code your terminal shows/);
    expect(text(html)).toMatch(/Only approve a code you started yourself/);
    expect(text(html)).toMatch(/read your findings/);
  });

  it("enables Approve only for a full code", () => {
    expect(view({ code: "ABCD" })).toMatch(/<button[^>]*disabled/);
    expect(view({ code: "ABCD-2345" })).not.toMatch(/<button[^>]*disabled/);
  });

  it("shows an error as an alert and confirms the terminal by name when approved", () => {
    expect(view({ error: "No terminal is waiting with that code." })).toMatch(/role="alert"[^>]*>No terminal is waiting/);
    const done = text(view({ state: "approved", client: "Felipe's laptop" }));
    expect(done).toMatch(/Felipe.s laptop is signed in/);
    expect(done).toMatch(/Go back to your terminal/);
  });

  it("keeps dashes out of its copy", () => {
    for (const html of [view(), view({ state: "approved", client: "x" })]) expect(text(html)).not.toMatch(/[–—]| - /);
  });
});

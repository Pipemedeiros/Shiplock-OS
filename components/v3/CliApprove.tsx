"use client";

import { useState } from "react";

/** Where the browser hands the code back: the terminal's own loopback
 * listener, never another host (the port comes from the CLI's link). */
export function callbackUrl(port: number, state: string, result: { code: string } | { error: string }): string {
  const params = new URLSearchParams({ ...result, state });
  return `http://127.0.0.1:${port}/callback?${params}`;
}

type State = "invalid" | "ready" | "authorizing" | "authorized" | "cancelled";

/** The consent step of `shiplock init` (migration 116), shaped like Claude
 * Code's: who is asking, what it may do, Authorize or Cancel. After
 * Authorize the browser returns to the terminal by itself; the code stays on
 * screen for pasting when the terminal runs elsewhere (SSH). */
export function CliApproveView({ state, client, code, error, returning, onAuthorize, onCancel }: {
  state: State; client: string | null; code: string | null; error: string | null; returning: boolean;
  onAuthorize: () => void; onCancel: () => void;
}) {
  return (
    <div className="v3-card" style={{ width: "100%", maxWidth: 440, minWidth: 0, overflowWrap: "anywhere" }}>
      <div className="v3-card-p" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {state === "invalid" ? (
          <>
            <h1 style={{ fontSize: 20, fontWeight: 500 }}>Sign in from your terminal</h1>
            <p className="v3-small">This link is incomplete. In your repository, run <code className="v3-mono">npx shiplock init</code> and use the link it opens.</p>
          </>
        ) : state === "cancelled" ? (
          <>
            <h1 style={{ fontSize: 20, fontWeight: 500 }}>Cancelled</h1>
            <p className="v3-small">Nothing was authorized. You can close this page.</p>
          </>
        ) : state === "authorized" && code ? (
          <>
            <h1 style={{ fontSize: 20, fontWeight: 500 }}>{returning ? "Returning to your terminal" : "Authorized"}</h1>
            <p className="v3-small">
              {returning ? "If your terminal does not continue, paste this code into it." : "Paste this code into your terminal."}
              {" "}Never send it to anyone.
            </p>
            <code className="v3-mono" style={{ display: "block", padding: "10px 12px", wordBreak: "break-all", userSelect: "all", border: "1px solid var(--line)", borderRadius: 6 }}>{code}</code>
          </>
        ) : (
          <>
            <h1 style={{ fontSize: 20, fontWeight: 500 }}>ShipLock CLI on {client} wants to use your account</h1>
            <p className="v3-small">
              It will read your findings and fix guidance, and answer ShipLock&apos;s tasks through your coding agent.
              It cannot change your code, your settings or your repositories.
            </p>
            <p className="v3-small">Only authorize a sign-in you started in your own terminal.</p>
            {error ? <p role="alert" className="v3-small" style={{ color: "var(--crit)" }}>{error}</p> : null}
            <div className="v3-row" style={{ gap: 8 }}>
              <button type="button" className="v3-btn v3-btn-sm v3-primary" style={{ minHeight: 44 }} disabled={state !== "ready"} onClick={onAuthorize}>
                {state === "authorizing" ? "Authorizing" : "Authorize"}
              </button>
              <button type="button" className="v3-btn v3-btn-sm v3-ghost" style={{ minHeight: 44 }} disabled={state !== "ready"} onClick={onCancel}>Cancel</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function CliApprove({ challenge, state: cliState, port, client }: {
  challenge: string | null; state: string | null; port: number | null; client: string;
}) {
  const [state, setState] = useState<State>(challenge && cliState ? "ready" : "invalid");
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function authorize() {
    if (!challenge || !cliState) return;
    setState("authorizing"); setError(null);
    try {
      const res = await fetch("/api/cli/approve", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ challenge, client }),
      });
      const body = (await res.json().catch(() => ({}))) as { code?: string; error?: string };
      if (!res.ok || !body.code) { setError(body.error ?? "Could not authorize. Try again."); setState("ready"); return; }
      setCode(body.code); setState("authorized");
      if (port) window.location.assign(callbackUrl(port, cliState, { code: body.code }));
    } catch {
      setError("Could not reach ShipLock. Try again."); setState("ready");
    }
  }

  function cancel() {
    setState("cancelled");
    if (port && cliState) window.location.assign(callbackUrl(port, cliState, { error: "access_denied" }));
  }

  return <CliApproveView state={state} client={client} code={code} error={error} returning={port !== null}
    onAuthorize={authorize} onCancel={cancel} />;
}

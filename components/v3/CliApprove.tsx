"use client";

import { useState } from "react";

const FULL = /^[A-HJ-NP-Z2-9]{8}$/;
const full = (code: string) => FULL.test(code.replace(/[\s-]/g, "").toUpperCase());

/** Approving a terminal sign-in (migration 115): the customer types the code
 * their own terminal shows. A link never carries it, so nobody can send one
 * that signs another person's terminal in. */
export function CliApproveView({ state, code, error, client, onCode, onSubmit }: {
  state: "ready" | "approving" | "approved"; code: string; error: string | null; client: string | null;
  onCode: (code: string) => void; onSubmit: () => void;
}) {
  return (
    <div className="v3-card" style={{ width: "100%", maxWidth: 420 }}>
      <div className="v3-card-p" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {state === "approved" ? (
          <>
            <h1 style={{ fontSize: 20, fontWeight: 500 }}>{client ?? "Your terminal"} is signed in</h1>
            <p className="v3-small">Go back to your terminal. You can close this page.</p>
          </>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); onSubmit(); }} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <h1 style={{ fontSize: 20, fontWeight: 500 }}>Sign in your terminal</h1>
            <p className="v3-small">
              Approving lets that terminal and your coding agent read your findings and answer ShipLock&apos;s tasks as you.
              It cannot change your code or your settings. Only approve a code you started yourself.
            </p>
            <label htmlFor="cli-code" className="v3-small">Enter the code your terminal shows</label>
            <input id="cli-code" name="code" value={code} onChange={(e) => onCode(e.target.value)}
              autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={9} placeholder="ABCD-2345"
              className="v3-mono" style={{ fontSize: 20, letterSpacing: "0.12em", padding: "10px 12px", minHeight: 44 }} />
            {error ? <p role="alert" className="v3-small" style={{ color: "var(--crit)" }}>{error}</p> : null}
            <button type="submit" className="v3-btn v3-btn-sm v3-primary" disabled={state !== "ready" || !full(code)}>
              {state === "approving" ? "Approving" : "Approve"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export function CliApprove() {
  const [state, setState] = useState<"ready" | "approving" | "approved">("ready");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [client, setClient] = useState<string | null>(null);

  async function submit() {
    setState("approving"); setError(null);
    try {
      const res = await fetch("/api/cli/approve", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userCode: code }),
      });
      const body = (await res.json().catch(() => ({}))) as { client?: string; error?: string };
      if (!res.ok) { setError(body.error ?? "Could not approve. Try again."); setState("ready"); return; }
      setClient(body.client ?? null); setState("approved");
    } catch {
      setError("Could not reach ShipLock. Try again."); setState("ready");
    }
  }

  return <CliApproveView state={state} code={code} error={error} client={client}
    onCode={(c) => { setCode(c); setError(null); }} onSubmit={submit} />;
}

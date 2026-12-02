import Link from "next/link";
import { StatusPage } from "@/components/v3/StatusPage";

// Onboarding happens in the terminal (Felipe 2026-12-02): `shiplock init`
// signs in, reads the repository from git and selects it. The browser only
// approves the sign-in and, when needed, GitHub's own App install, which
// returns here with ?github=.
export type GithubReturn = "connected" | "permissions" | "error" | null;

const RESULT: Record<Exclude<GithubReturn, null>, { alert: boolean; text: string }> = {
  connected: { alert: false, text: "GitHub is connected. Return to your terminal: setup continues by itself." },
  permissions: { alert: true, text: "The GitHub App is missing a permission ShipLock needs. Install it again and accept every permission, then run the command again." },
  error: { alert: true, text: "GitHub did not finish connecting. Run the command again." },
};

export function TerminalSetup({ github }: { github: GithubReturn }) {
  const result = github ? RESULT[github] : null;
  return (
    <StatusPage eyebrow="Setup" title="Set up ShipLock from your terminal.">
      {result ? (
        <div role={result.alert ? "alert" : "status"} className="v3-card v3-card-p"
          style={{ marginBottom: 20, borderColor: result.alert ? "var(--crit)" : undefined }}>
          {result.text}
        </div>
      ) : null}
      <p className="v3-sub" style={{ fontSize: 16.5, maxWidth: 580 }}>
        Run this in your repository. It signs you in, reads the repository from git, and adds ShipLock to your coding agent.
      </p>
      <pre className="v3-card v3-card-p v3-mono" style={{ marginTop: 18, fontSize: 15, userSelect: "all" }}>npx shiplock init</pre>
      <p className="v3-small" style={{ marginTop: 18, maxWidth: 580 }}>
        ShipLock reads your code and checks every pull request. It writes no code and will never push to your default branch.
        Your coding agent makes every fix in its own session.
      </p>
      <div className="v3-row" style={{ gap: 12, marginTop: 28 }}>
        <Link href="/dashboard" className="v3-btn v3-ghost">Open your dashboard</Link>
      </div>
    </StatusPage>
  );
}

import Link from "next/link";
import { requireDashboardSession } from "@/lib/dashboard";
import { getOpenFindings } from "@/lib/agent/dashboardData";
import { getRecentPullRequestReviews } from "@/lib/agent/pullRequestReviews";
import { Sev } from "@/components/v3/FindingParts";
import { getAiActivity } from "@/lib/intelligence/activity";
import { Fold } from "@/components/v3/Fold";
import { CheckedPullRequests } from "@/components/v3/CheckedPullRequests";

/**
 * The customer's pull requests, as ShipLock's PR check read them.
 *
 * ShipLock writes no code (AGENTS.md, Felipe 2026-12-02): the customer's
 * agent opens every fix, and this page shows the verdict ShipLock gave each
 * pull request, plus the open findings their agent can take on next.
 * Authorization changes stay the customer's call.
 */
export const metadata = { title: "Pull requests" };

export default async function PullRequests() {
  const { userId } = await requireDashboardSession();
  const [findings, reviews, ai] = await Promise.all([getOpenFindings(userId), getRecentPullRequestReviews(userId),
    getAiActivity(userId)]);

  const eligible = findings.filter((f) => f.fixKind === "pr");
  const manual = findings.filter((f) => f.fixKind !== "pr");

  return (
    <>
      <div className="v3-page-hd">
        <div>
          <h1>Pull requests</h1>
          <p className="v3-small" style={{ marginTop: 6 }}>Checked automatically. Your agent writes the fixes. ShipLock never opens, merges or deploys a pull request.</p>
        </div>
      </div>

      <div className="v3-stack">
        <CheckedPullRequests reviews={reviews} ai={ai} />

        {eligible.length > 0 ? (
          <Fold title="Ready for your agent" status={`${eligible.length} mechanical fixes`}>
            <div>
              <p className="v3-small" style={{ marginBottom: 12 }}>
                Hand each one to your agent from Issues; ShipLock checks the pull request it opens.
              </p>
              <div className="v3-list">
                {eligible.map((f) => (
                  <div key={f.rowId} className="v3-between v3-row-pad">
                    <span style={{ fontSize: 14 }}>{f.title}</span>
                    <Sev severity={f.severity} />
                  </div>
                ))}
              </div>
            </div>
          </Fold>
        ) : null}

        {manual.length > 0 ? (
          <Fold title="Manual fixes" status={`${manual.length} need your decision`}>
            <div>
              <p className="v3-small" style={{ marginBottom: 12 }}>
                Architecture decisions, not mechanical changes. The call is yours.
              </p>
              <div className="v3-list">
                {manual.map((f) => (
                  <div key={f.rowId} className="v3-between v3-row-pad">
                    <span style={{ fontSize: 14 }}>{f.title}</span>
                    <Sev severity={f.severity} />
                  </div>
                ))}
              </div>
              <Link href="/dashboard/risks" className="v3-btn v3-btn-sm v3-ghost" style={{ marginTop: 12 }}>
                View issues
              </Link>
            </div>
          </Fold>
        ) : null}
      </div>
    </>
  );
}

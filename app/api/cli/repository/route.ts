import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authMcp } from "@/lib/mcpAuth";
import { env } from "@/lib/env";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getInstallationToken, listRepos } from "@/lib/deep/github";
import { enqueueAuditJob } from "@/lib/jobs/queue";

// `shiplock init` names the repository from git; there is no picker in the
// browser (Felipe 2026-12-02). Token authenticated. The name is a request:
// the repository is selected only if this account's GitHub installation can
// read it right now, and then under GitHub's own spelling. Selection only
// adds, never deselects. The first audit is queued once per repository.

// GitHub owners are letters, digits and hyphens; a name is never "." or "..".
const Body = z.object({ repository: z.string().max(140).regex(/^[A-Za-z0-9-]+\/(?!\.\.?$)[\w.-]+$/) });
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(req: NextRequest) {
  const ctx = await authMcp(req);
  if ("error" in ctx) return ctx.error;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "Name a repository as owner/name." }, 400);

  // Installing the App, or granting it this repository, happens on GitHub; the
  // connect route ties the install back to the signed-in browser account.
  const install = { state: "install", url: `${env.NEXT_PUBLIC_APP_URL}/api/deep/github/connect` };
  const admin = getSupabaseAdmin();
  const { data: profile } = await admin.from("user_profiles").select("github_installation_id").eq("id", ctx.userId).single();
  const installationId = profile?.github_installation_id as number | null;
  if (!installationId) return json(install);

  let repo;
  try {
    const wanted = parsed.data.repository.toLowerCase();
    repo = (await listRepos(await getInstallationToken(installationId))).find((r) => r.fullName.toLowerCase() === wanted);
  } catch {
    // Never read a transport failure as "not granted".
    return json({ error: "Could not reach GitHub. Try again in a moment." }, 502);
  }
  if (!repo) return json(install);

  const { data: row, error } = await admin.from("repositories").upsert({
    user_id: ctx.userId, full_name: repo.fullName, github_repo_id: repo.id ? Number(repo.id) : null,
    default_branch: repo.defaultBranch, private: repo.isPrivate ?? true, selected: true,
  }, { onConflict: "user_id,full_name" }).select("id, last_audit_at").single();
  if (error || !row) return json({ error: "Could not select the repository. Try again." }, 503);

  if (!row.last_audit_at) {
    // The key makes a rerun of init harmless: one first audit per repository.
    await enqueueAuditJob(ctx.userId, row.id as string, `cli:first:${row.id}`).catch(() => {
      console.error("[api/cli/repository] first audit not queued");
    });
  }
  return json({ state: "selected", repository: repo.fullName });
}

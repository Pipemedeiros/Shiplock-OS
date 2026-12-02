-- 114: ShipLock writes no code (AGENTS.md, Felipe 2026-12-02). The clicked
-- and agent-requested fix pull requests are gone from the product, so their
-- receipts, grants and functions go too. Released after the webhook stopped
-- calling record_repair_merge. execution_jobs keeps 'repair' in its kind
-- check so historical rows stay valid; nothing enqueues or claims one.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('request_repair_action', 'complete_repair_action', 'record_repair_merge',
                        'grant_agent_prs', 'revoke_agent_prs', 'request_agent_repair_action')
  loop
    execute format('drop function %s', f.sig);
  end loop;
end $$;

drop table if exists public.repair_action_receipts;
drop table if exists public.agent_pr_grants;

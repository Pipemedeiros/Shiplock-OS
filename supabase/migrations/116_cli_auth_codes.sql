-- 116: terminal sign-in the way Claude Code does it (Felipe 2026-12-02,
-- replacing 115's typed device code). `shiplock init` opens shiplock.dev/cli
-- with a PKCE challenge (S256 of a secret only the CLI holds). The signed-in
-- customer clicks Authorize; ShipLock stores a random code's SHA-256 bound
-- to that challenge and hands the code back to the CLI through a 127.0.0.1
-- callback, or shows it for pasting over SSH. The CLI redeems it once,
-- within five minutes, with the matching verifier, for one ordinary API
-- token (api_tokens: hash only, 10-token cap). A leaked code is useless
-- without the verifier. Service only.
drop function if exists public.start_cli_login(text, text, text);
drop function if exists public.approve_cli_login(uuid, text);
drop function if exists public.claim_cli_login(text);
drop table if exists public.cli_logins;

create table public.cli_auth_codes (
  id uuid primary key default gen_random_uuid(),
  code_hash text not null unique check (code_hash ~ '^[a-f0-9]{64}$'),
  challenge text not null check (challenge ~ '^[A-Za-z0-9_-]{43}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  client_name text not null check (length(client_name) between 1 and 60),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '5 minutes',
  consumed_at timestamptz
);
create index cli_auth_codes_user_open on public.cli_auth_codes(user_id) where consumed_at is null;
alter table public.cli_auth_codes enable row level security;
revoke all on public.cli_auth_codes from public, anon, authenticated;
grant select, insert, update, delete on public.cli_auth_codes to service_role;

-- Issue: after the customer clicks Authorize. Prunes old rows; at most
-- twenty unexpired, unredeemed codes per account.
create function public.issue_cli_code(p_user uuid, p_code_hash text, p_challenge text, p_client text)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  delete from public.cli_auth_codes where expires_at < now() - interval '1 day';
  if (select count(*) from public.cli_auth_codes
      where user_id = p_user and consumed_at is null and expires_at > now()) >= 20 then
    raise exception 'too many open sign-ins';
  end if;
  insert into public.cli_auth_codes(user_id, code_hash, challenge, client_name)
    values (p_user, p_code_hash, p_challenge, p_client);
end $$;

-- Redeem: the CLI's exchange. Returns the user once, only with the challenge
-- the code was issued for and before it expires; otherwise no row.
create function public.redeem_cli_code(p_code_hash text, p_challenge text)
returns table(user_id uuid, client_name text)
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  return query
    update public.cli_auth_codes c set consumed_at = now()
      where c.code_hash = p_code_hash and c.challenge = p_challenge
        and c.consumed_at is null and c.expires_at > now()
      returning c.user_id, c.client_name;
end $$;

revoke all on function public.issue_cli_code(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.redeem_cli_code(text, text) from public, anon, authenticated;
grant execute on function public.issue_cli_code(uuid, text, text, text) to service_role;
grant execute on function public.redeem_cli_code(text, text) to service_role;

-- 115: terminal sign-in for `shiplock init` (Felipe 2026-12-02: onboarding
-- happens in the terminal). A device flow: the CLI holds a random device
-- secret (only its SHA-256 is stored) and shows a short code; the signed-in
-- customer types that code on shiplock.dev/cli and approves; the CLI's next
-- poll claims the approval once and the route mints one ordinary API token
-- (api_tokens, same hash-only storage and 10-token cap). Ten minutes, single
-- use, service only. The code is typed, never prefilled from a link, so a
-- sent link cannot make someone approve another person's terminal.
create table public.cli_logins (
  id uuid primary key default gen_random_uuid(),
  device_hash text not null unique check (device_hash ~ '^[a-f0-9]{64}$'),
  user_code text not null check (user_code ~ '^[A-HJ-NP-Z2-9]{8}$'),
  client_name text not null check (length(client_name) between 1 and 60),
  user_id uuid references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes',
  approved_at timestamptz,
  consumed_at timestamptz,
  check ((approved_at is null) = (user_id is null))
);
create unique index cli_logins_open_code on public.cli_logins(user_code) where consumed_at is null;
alter table public.cli_logins enable row level security;
revoke all on public.cli_logins from public, anon, authenticated;
grant select, insert, update, delete on public.cli_logins to service_role;

-- Start: prune old rows, cap open logins, store the hashed secret and code.
create function public.start_cli_login(p_device_hash text, p_user_code text, p_client text)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  delete from public.cli_logins where expires_at < now() - interval '1 day';
  update public.cli_logins set consumed_at = now() where consumed_at is null and expires_at < now();
  if (select count(*) from public.cli_logins where consumed_at is null) >= 1000 then
    raise exception 'too many open logins';
  end if;
  insert into public.cli_logins(device_hash, user_code, client_name) values (p_device_hash, p_user_code, p_client);
end $$;

-- Approve: the signed-in customer, by the code they typed, while it is open.
create function public.approve_cli_login(p_user uuid, p_user_code text)
returns text language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_client text;
begin
  update public.cli_logins set user_id = p_user, approved_at = now()
    where user_code = p_user_code and approved_at is null and consumed_at is null and expires_at > now()
    returning client_name into v_client;
  if v_client is null then raise exception 'login unavailable'; end if;
  return v_client;
end $$;

-- Claim: the CLI's poll. pending until approved; the approved user exactly
-- once; unavailable when expired, used or unknown.
create function public.claim_cli_login(p_device_hash text)
returns table(status text, user_id uuid, client_name text)
language plpgsql security definer set search_path = pg_catalog, public as $$
declare r public.cli_logins;
begin
  select * into r from public.cli_logins l where l.device_hash = p_device_hash for update;
  if not found or r.consumed_at is not null or r.expires_at <= now() then
    return query select 'unavailable'::text, null::uuid, null::text; return;
  end if;
  if r.approved_at is null then
    return query select 'pending'::text, null::uuid, null::text; return;
  end if;
  update public.cli_logins set consumed_at = now() where id = r.id;
  return query select 'approved'::text, r.user_id, r.client_name;
end $$;

revoke all on function public.start_cli_login(text,text,text) from public, anon, authenticated;
revoke all on function public.approve_cli_login(uuid,text) from public, anon, authenticated;
revoke all on function public.claim_cli_login(text) from public, anon, authenticated;
grant execute on function public.start_cli_login(text,text,text) to service_role;
grant execute on function public.approve_cli_login(uuid,text) to service_role;
grant execute on function public.claim_cli_login(text) to service_role;

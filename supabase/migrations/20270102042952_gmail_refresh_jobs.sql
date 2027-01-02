-- One coalescing request and one lease per mailbox owner. The browser may
-- request a refresh, and only trusted server processes may claim or finish it.
create table public.gmail_refresh_jobs (
  user_id uuid primary key references auth.users (id) on delete cascade,
  requested_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  last_success_at timestamptz,
  last_change_at timestamptz,
  error_message text,
  lease_token uuid,
  lease_until timestamptz,
  check ((lease_token is null) = (lease_until is null))
);

alter table public.gmail_refresh_jobs enable row level security;
revoke all on public.gmail_refresh_jobs from public, anon, authenticated;
grant select (user_id, requested_at, started_at, finished_at, last_success_at,
  last_change_at, error_message, lease_until) on public.gmail_refresh_jobs to authenticated;
grant update (requested_at) on public.gmail_refresh_jobs to authenticated;
grant select, insert, update on public.gmail_refresh_jobs to service_role;

create policy gmail_refresh_read_own on public.gmail_refresh_jobs for select to authenticated
  using (user_id = (select auth.uid()));
create policy gmail_refresh_request_own on public.gmail_refresh_jobs for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

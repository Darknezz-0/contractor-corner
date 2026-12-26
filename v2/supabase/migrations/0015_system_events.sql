-- System logs (Rob, Dec 26, 2026): platform-level events for support
-- and debugging — signups, business creation, trial starts, checkout
-- attempts/failures, support tickets, password resets, admin actions,
-- server errors. Service-role only; no client policies.
create table if not exists public.system_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  level text not null default 'info' check (level in ('info', 'warn', 'error')),
  event_type text not null,
  message text not null,
  actor_email text,
  workspace_id bigint references public.workspaces(id) on delete set null,
  business_name text,
  detail jsonb not null default '{}'::jsonb
);
create index if not exists system_events_created_idx
  on public.system_events (created_at desc);
create index if not exists system_events_type_created_idx
  on public.system_events (event_type, created_at desc);
create index if not exists system_events_workspace_created_idx
  on public.system_events (workspace_id, created_at desc);
alter table public.system_events enable row level security;
-- No client policies: service-role only, read via Platform Admin.

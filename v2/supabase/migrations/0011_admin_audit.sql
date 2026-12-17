-- Admin backend (Rob, Dec 16, 2026): every admin action is logged.
create table if not exists public.admin_audit_log (
  id bigint generated always as identity primary key,
  admin_email text not null,
  action text not null,
  target text,
  detail text,
  created_at timestamptz not null default now()
);
alter table public.admin_audit_log enable row level security;
-- No client policies: service-role only.

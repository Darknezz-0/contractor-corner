create table if not exists public.support_tickets (
  id bigint generated always as identity primary key,
  workspace_id bigint references public.workspaces(id) on delete set null,
  business_name text,
  requester_name text,
  requester_role text,
  reply_email text not null,
  message text not null,
  status text not null default 'open',
  priority text not null default 'normal',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists support_tickets_status_created_idx on public.support_tickets (status, created_at desc);
alter table public.support_tickets enable row level security;

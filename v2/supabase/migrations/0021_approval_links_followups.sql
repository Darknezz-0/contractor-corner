-- Customer approval links, follow-up send log, voice-invoice
-- idempotency (Rob-approved MyCo verdict, Jan 2, 2027).
-- Service-role only: RLS on, no member policies, so field seats can
-- never read money/signature rows directly. App access is office-only
-- server actions; the public page uses the service client server-side
-- with an exact token-hash match.

create table if not exists public.approval_links (
  id bigint generated always as identity primary key,
  workspace_id bigint not null references public.workspaces(id) on delete cascade,
  job_id bigint not null references public.jobs(id) on delete cascade,
  document_id bigint not null references public.documents(id) on delete cascade,
  token_hash text not null unique,
  estimate_hash text not null,
  total_cents bigint not null,
  deposit_cents bigint not null default 0,
  status text not null default 'pending' check (status in ('pending','signed','revoked')),
  expires_at timestamptz not null,
  sent_to text not null default '',
  created_by_name text not null default '',
  signed_name text,
  signed_at timestamptz,
  signed_ip text,
  created_at timestamptz not null default now()
);
create index if not exists approval_links_job_idx on public.approval_links (job_id, created_at desc);
alter table public.approval_links enable row level security;

create table if not exists public.followup_sends (
  id bigint generated always as identity primary key,
  workspace_id bigint not null references public.workspaces(id) on delete cascade,
  job_id bigint not null references public.jobs(id) on delete cascade,
  kind text not null check (kind in ('quote','invoice')),
  ref_id bigint not null,
  channel text not null check (channel in ('email','copy')),
  sent_to text not null default '',
  sent_by_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists followup_sends_lookup_idx
  on public.followup_sends (workspace_id, kind, ref_id, created_at desc);
alter table public.followup_sends enable row level security;

create table if not exists public.voice_invoice_keys (
  id bigint generated always as identity primary key,
  workspace_id bigint not null references public.workspaces(id) on delete cascade,
  idempotency_key text not null,
  job_id bigint references public.jobs(id) on delete set null,
  invoice_id bigint references public.invoices(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (workspace_id, idempotency_key)
);
alter table public.voice_invoice_keys enable row level security;

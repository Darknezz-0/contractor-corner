-- Rate limiting (Dec 26, 2026): DB-backed abuse damping for signup,
-- password reset, invite-code guessing, support tickets and Advisor
-- bursts. Subjects are SHA-256 hashes only — no raw emails or IPs.
-- Service-role only; no client policies. Rows are pruned
-- opportunistically by lib/rate-limit.ts after each hit.
create table if not exists public.rate_limit_hits (
  id bigint generated always as identity primary key,
  bucket text not null,
  subject_hash text not null,
  created_at timestamptz not null default now()
);
create index if not exists rate_limit_hits_lookup_idx
  on public.rate_limit_hits (bucket, subject_hash, created_at desc);
alter table public.rate_limit_hits enable row level security;
-- No client policies: service-role only.

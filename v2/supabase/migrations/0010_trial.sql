-- First two months free (Rob, Dec 16, 2026): opt-in trial, no card
-- asked until they choose to pay. Trial start/end logged on the
-- workspace; during trial the business has full paid-plan access;
-- after it ends without a subscription they drop to the free tier
-- (4 jobs/month). Billing itself is Stripe (test mode until Rob
-- flips live).
alter table public.workspaces
  add column if not exists trial_started_at timestamptz,
  add column if not exists trial_ends_at timestamptz;

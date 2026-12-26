-- 0017: billing lifecycle (renumbered Dec 26, 2026: 0016 is rate_limits, already applied live) cache columns (Dec 26, 2026).
--
-- subscription_paid_through: end of the period the business has
-- actually PAID for. It only advances while the subscription is
-- active/trialing. When a renewal payment fails, Stripe advances
-- subscription_current_period_end into the new unpaid period and marks
-- the subscription past_due — access must run to paid_through, not to
-- the unpaid period end (an annual past_due would otherwise get up to
-- a year of unpaid full access).
--
-- subscription_cancel_at_period_end: a cancel is scheduled; access
-- runs to subscription_current_period_end, then Stripe deletes the
-- subscription. Lets Billing show "cancelled, full access until …".
--
-- Code tolerates these columns being absent (webhook writes fall back
-- to the old column set), so this migration can land before or after
-- the deploy — but apply it before live billing is enabled.

alter table public.workspaces
  add column if not exists subscription_paid_through timestamptz,
  add column if not exists subscription_cancel_at_period_end boolean not null default false;

comment on column public.workspaces.subscription_paid_through is
  'End of the subscription period actually paid for; advances only while active/trialing. Past_due access runs to this date, then free plan.';
comment on column public.workspaces.subscription_cancel_at_period_end is
  'True when the customer cancelled in the portal; full access until subscription_current_period_end.';

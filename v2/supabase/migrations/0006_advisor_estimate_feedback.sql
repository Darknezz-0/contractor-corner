-- Contractor Corner — Supabase migration 0006: Advisor estimate feedback
--
-- Adds a distinct alert type for model-backed estimate feedback so it can
-- be deduped/suppressed by frozen document independently of the rules-only
-- missing-materials/labour and forgotten-expenses alerts.
--
-- Run migrations 0001–0005 first, then this migration, before deploying
-- code that writes `estimate_feedback` alerts. No table or RLS change is
-- needed: advisor_alerts already stores the message and structured
-- figures, and advisor_usage_monthly already has inference_calls.

ALTER TYPE public.advisor_check_type_enum
  ADD VALUE IF NOT EXISTS 'estimate_feedback';

COMMENT ON COLUMN public.advisor_usage_monthly.inference_calls IS
  'Actual Advisor model calls this month. Each model call also counts toward the monthly Advisor ceiling through check_runs; estimate feedback increments inference_calls without counting a second check run.';

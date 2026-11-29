-- Contractor Corner — Supabase migration 0005: Advisor monthly check-run counter
-- Follows 0004 on branch standalone-v2 (Darknezz-0/contractor-corner).
-- NOT yet applied: ships with the 2026-11-27 free-tier loophole fixes in
-- the standalone draft; run it when that code merges. Do NOT run before
-- the code that reads `check_runs` lands.
--
-- 0004 created advisor_usage_monthly with inference_calls for Phase 2
-- and noted "hitting it turns inference off while rules keep running".
-- In Phase 1 there is no inference, so a ceiling that only gated
-- inference would gate nothing. The 2026-11-27 fix changes that: the
-- ceiling now governs the rules-only check runs themselves, counted in
-- the new `check_runs` column — one per event-triggered Advisor
-- evaluation (estimate issued, cost recorded). Dashboard re-surfaces
-- do not consume the budget. At check_runs >= ceiling, further
-- evaluations are refused until the next month. `inference_calls`
-- stays 0 in Phase 1; Phase 2 inference calls are counted separately
-- in that column.
--
-- No RLS change: the table already has RLS enabled with a
-- member-select policy; writes go through the service-role client
-- (see lib/advisor/usage.ts), as with advisor_alerts.

ALTER TABLE public.advisor_usage_monthly
  ADD COLUMN IF NOT EXISTS check_runs integer NOT NULL DEFAULT 0 CHECK (check_runs >= 0);

COMMENT ON COLUMN public.advisor_usage_monthly.check_runs IS
  'Advisor check runs used this month (one per event-triggered evaluation: estimate issued, cost recorded). Phase 1 rules-only; the monthly ceiling (default 50) blocks further evaluations at this count. Phase 2 inference calls are counted separately in inference_calls.';

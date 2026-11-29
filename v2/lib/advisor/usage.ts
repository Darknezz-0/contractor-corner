// Advisor monthly usage — the counter behind the 50-use ceiling.
//
// One "use" is one event-triggered Advisor evaluation: an estimate
// issued (runEstimateChecks) or a cost recorded (runOverrunCheck).
// Every use writes one count into `advisor_usage_monthly.check_runs`
// for the current Chicago month, and the count lives in the database
// so it survives restarts. At the ceiling, further evaluations are
// refused with AdvisorLimitError until the next month.
//
// Notes on scope (decided 2026-11-27, free-tier loophole fix):
// - The ceiling applies to every workspace, free or paid. The $99 paid
//   tier lifts the 5-jobs-per-month job limit; it does not lift the
//   Advisor ceiling — the contract for this fix sets the ceiling at 50
//   with no paid exception.
// - The dashboard's overrun re-check does NOT consume the budget and
//   does NOT run when blocked: it only re-surfaces conditions the event
//   path already evaluated, and a dashboard load must never burn the
//   month's budget (one load over ten active jobs would otherwise cost
//   ten uses). Callers pass { recordUse: false } for that path.
// - Migration 0004 created this table for Phase 2 inference and noted
//   "hitting it turns inference off while rules keep running". In
//   Phase 1 there is no inference, so a ceiling that only gated
//   inference would gate nothing — the ceiling now governs the
//   rules-only check runs themselves, counted in the new `check_runs`
//   column (migration 0005). `inference_calls` stays 0 in Phase 1.
// - The increment uses the same optimistic-concurrency pattern as the
//   document-number counter (update … where check_runs = current,
//   retry on a lost race), so two simultaneous uses never lose a count.

import type { SupabaseClient } from "@supabase/supabase-js";
import { currentMonthPrefix, dbError } from "@/lib/db/helpers";
import type { Sess } from "@/lib/db/session";
import { advisorMonthlyCeiling } from "@/lib/env";
import type { AdvisorUsageMonthlyRow } from "@/lib/db/types";

/** Thrown when the workspace has used its Advisor checks for the month. */
export class AdvisorLimitError extends Error {
  used: number;
  limit: number;
  constructor(used: number, limit: number) {
    super(
      `You've used all ${limit} Advisor checks this month (${used} of ${limit}). Advisor checks start again on the 1st of next month.`,
    );
    this.name = "AdvisorLimitError";
    this.used = used;
    this.limit = limit;
  }
}

export interface AdvisorUsage {
  month: string;
  used: number;
  limit: number;
  blocked: boolean;
}

async function loadRow(
  admin: SupabaseClient,
  wsId: number,
  month: string,
): Promise<AdvisorUsageMonthlyRow | null> {
  const { data, error } = await admin
    .from("advisor_usage_monthly")
    .select("check_runs, ceiling")
    .eq("workspace_id", wsId)
    .eq("month", month)
    .maybeSingle();
  if (error) throw dbError("Loading Advisor usage", error);
  return (data as AdvisorUsageMonthlyRow | null) ?? null;
}

/** This month's Advisor usage for the workspace (0 when nothing used yet). */
export async function getAdvisorUsage(
  admin: SupabaseClient,
  sess: Sess,
): Promise<AdvisorUsage> {
  const month = currentMonthPrefix();
  const row = await loadRow(admin, sess.wsId, month);
  const used = row?.check_runs ?? 0;
  const limit = row?.ceiling ?? advisorMonthlyCeiling();
  return { month, used, limit, blocked: used >= limit };
}

/**
 * Records one Advisor use for the current month, or throws
 * AdvisorLimitError when the ceiling is already reached (nothing is
 * recorded for a refused use). Returns the usage after recording.
 */
export async function takeAdvisorUse(
  admin: SupabaseClient,
  sess: Sess,
): Promise<AdvisorUsage> {
  const month = currentMonthPrefix();
  const limit = advisorMonthlyCeiling();
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await loadRow(admin, sess.wsId, month);
    if (row) {
      const used = row.check_runs ?? 0;
      const ceiling = row.ceiling ?? limit;
      if (used >= ceiling) {
        throw new AdvisorLimitError(used, ceiling);
      }
      const { data: updated, error: updErr } = await admin
        .from("advisor_usage_monthly")
        .update({ check_runs: used + 1 })
        .eq("workspace_id", sess.wsId)
        .eq("month", month)
        .eq("check_runs", used)
        .select("check_runs");
      if (updErr) throw dbError("Recording Advisor usage", updErr);
      if (updated && updated.length > 0) {
        const next = used + 1;
        return { month, used: next, limit: ceiling, blocked: next >= ceiling };
      }
      // Another request won the race — re-read and retry.
      continue;
    }
    const { error: insErr } = await admin.from("advisor_usage_monthly").insert({
      workspace_id: sess.wsId,
      month,
      check_runs: 1,
      ceiling: limit,
    });
    if (insErr) {
      if (/duplicate/i.test(insErr.message)) continue; // Row appeared — re-read.
      throw dbError("Recording Advisor usage", insErr);
    }
    return { month, used: 1, limit, blocked: 1 >= limit };
  }
  throw new Error("Could not record the Advisor check — please try again.");
}

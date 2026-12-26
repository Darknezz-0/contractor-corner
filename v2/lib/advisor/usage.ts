// Advisor monthly usage — the counter behind the 50-use ceiling.
//
// One "use" is one event-triggered Advisor evaluation or one model-backed
// field-note extraction. Every use writes one count into
// `advisor_usage_monthly.check_runs` for the current Chicago month. Every
// actual model call also increments `inference_calls`.
//
// At the ceiling, no further model call is made. Rules-only checks and
// rules-only field-note extraction still run; they simply do not consume
// another counted use once the ceiling has been reached.
//
// The increments use optimistic concurrency (update … where the current
// count still matches, retry on a lost race), so simultaneous uses do not
// lose counts.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Sess } from "@/lib/db/session";
import { advisorGlobalMonthlyCeiling, advisorMonthlyCeiling } from "@/lib/env";
import {
  ADVISOR_GLOBAL_BLOCKED_MESSAGE,
  RATE_BUCKETS,
  globalCeilingState,
} from "@/lib/rate-limit-core";
import { createHash } from "crypto";
import { monthPrefixChicago } from "@/lib/money";
import type { AdvisorUsageMonthlyRow } from "@/lib/db/types";

/** Thrown when the workspace has used its Advisor checks for the month. */
export class AdvisorLimitError extends Error {
  used: number;
  limit: number;
  constructor(used: number, limit: number, message?: string) {
    super(
      message ??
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
  inferenceCalls: number;
}

function usageError(action: string, error: { message: string } | null): Error {
  return new Error(`${action} failed: ${error?.message ?? "unknown database error"}`);
}

function currentMonthPrefix(): string {
  return monthPrefixChicago(new Date());
}

async function loadRow(
  admin: SupabaseClient,
  wsId: number,
  month: string,
): Promise<AdvisorUsageMonthlyRow | null> {
  const { data, error } = await admin
    .from("advisor_usage_monthly")
    .select("check_runs, inference_calls, ceiling")
    .eq("workspace_id", wsId)
    .eq("month", month)
    .maybeSingle();
  if (error) throw usageError("Loading Advisor usage", error);
  return (data as AdvisorUsageMonthlyRow | null) ?? null;
}

function toUsage(
  month: string,
  row: AdvisorUsageMonthlyRow | null,
  fallbackLimit: number,
): AdvisorUsage {
  const used = row?.check_runs ?? 0;
  const limit = row?.ceiling ?? fallbackLimit;
  return {
    month,
    used,
    limit,
    blocked: used >= limit,
    inferenceCalls: row?.inference_calls ?? 0,
  };
}

/** This month's Advisor usage for the workspace (0 when nothing used yet). */
export async function getAdvisorUsage(
  admin: SupabaseClient,
  sess: Sess,
): Promise<AdvisorUsage> {
  const month = currentMonthPrefix();
  const row = await loadRow(admin, sess.wsId, month);
  return toUsage(month, row, advisorMonthlyCeiling());
}


/** Throttled system_events insert for global-ceiling alert/block. */
async function logCeilingEventOnce(
  admin: SupabaseClient,
  level: "warn" | "error",
  message: string,
  throttleHours: number,
): Promise<void> {
  try {
    const since = new Date(Date.now() - throttleHours * 3600 * 1000).toISOString();
    const { data } = await admin
      .from("system_events")
      .select("id")
      .eq("event_type", "advisor_global_ceiling")
      .gte("created_at", since)
      .limit(1);
    if (data && data.length > 0) return;
    await admin.from("system_events").insert({
      level,
      event_type: "advisor_global_ceiling",
      message,
      detail: {},
    });
  } catch {
    // Logging must never break the Advisor path.
  }
}

/**
 * Burst + global spend guards, checked before a use is recorded.
 * Burst: 10 uses / 10 min per business (rate_limit_hits, fail-open
 * if that table is unreachable). Global: sum of all businesses'
 * check_runs this month vs ADVISOR_GLOBAL_MONTHLY_CEILING
 * (default 5,000) — 80% logs an alert event, 100% refuses.
 */
async function checkBurstAndGlobalCeiling(
  admin: SupabaseClient,
  sess: Sess,
  month: string,
): Promise<void> {
  const burst = RATE_BUCKETS.advisor_burst;
  try {
  const subjectHash = createHash("sha256").update(String(sess.wsId)).digest("hex");
  const since = new Date(Date.now() - burst.windowSeconds * 1000).toISOString();
  const { count, error: burstErr } = await admin
    .from("rate_limit_hits")
    .select("id", { count: "exact", head: true })
    .eq("bucket", "advisor_burst")
    .eq("subject_hash", subjectHash)
    .gte("created_at", since);
  if (!burstErr && (count ?? 0) >= burst.limit) {
    throw new AdvisorLimitError(count ?? burst.limit, burst.limit, burst.message);
  }
  if (!burstErr) {
    await admin
      .from("rate_limit_hits")
      .insert({ bucket: "advisor_burst", subject_hash: subjectHash })
      .then(() => undefined, () => undefined);
  }
  } catch (e) {
    if (e instanceof AdvisorLimitError) throw e;
    // Burst counting is fail-open; the ceilings below still apply.
  }

  const ceiling = advisorGlobalMonthlyCeiling();
  const { data: rows, error: sumErr } = await admin
    .from("advisor_usage_monthly")
    .select("check_runs")
    .eq("month", month);
  if (sumErr) throw usageError("Loading Advisor usage", sumErr);
  const total = ((rows ?? []) as { check_runs: number }[]).reduce(
    (n, r) => n + (r.check_runs ?? 0),
    0,
  );
  const state = globalCeilingState(total, ceiling);
  if (state === "blocked") {
    await logCeilingEventOnce(
      admin,
      "error",
      `Advisor global ceiling reached: ${total}/${ceiling} checks this month — model-backed checks paused`,
      1,
    );
    throw new AdvisorLimitError(total, ceiling, ADVISOR_GLOBAL_BLOCKED_MESSAGE);
  }
  if (state === "alert") {
    await logCeilingEventOnce(
      admin,
      "warn",
      `Advisor global usage at ${total}/${ceiling} checks this month (80% alert)`,
      24,
    );
  }
}

/**
 * Records one Advisor use for the current month, or throws
 * AdvisorLimitError when the ceiling is already reached (nothing is
 * recorded for a refused use). Pass `inference: true` when this use is
 * the reservation immediately before an actual model call; that also
 * increments `inference_calls` in the same update.
 */
export async function takeAdvisorUse(
  admin: SupabaseClient,
  sess: Sess,
  options?: { inference?: boolean },
): Promise<AdvisorUsage> {
  const month = currentMonthPrefix();
  const limit = advisorMonthlyCeiling();
  const inference = options?.inference === true;
  await checkBurstAndGlobalCeiling(admin, sess, month);

  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await loadRow(admin, sess.wsId, month);
    if (row) {
      const used = row.check_runs ?? 0;
      const inferenceCalls = row.inference_calls ?? 0;
      const ceiling = row.ceiling ?? limit;
      if (used >= ceiling) {
        throw new AdvisorLimitError(used, ceiling);
      }
      const nextUsed = used + 1;
      const nextInferenceCalls = inferenceCalls + (inference ? 1 : 0);
      const { data: updated, error: updErr } = await admin
        .from("advisor_usage_monthly")
        .update({
          check_runs: nextUsed,
          inference_calls: nextInferenceCalls,
        })
        .eq("workspace_id", sess.wsId)
        .eq("month", month)
        .eq("check_runs", used)
        .eq("inference_calls", inferenceCalls)
        .select("check_runs, inference_calls, ceiling");
      if (updErr) throw usageError("Recording Advisor usage", updErr);
      if (updated && updated.length > 0) {
        return {
          month,
          used: nextUsed,
          limit: ceiling,
          blocked: nextUsed >= ceiling,
          inferenceCalls: nextInferenceCalls,
        };
      }
      // Another request won the race — re-read and retry.
      continue;
    }

    const { error: insErr } = await admin.from("advisor_usage_monthly").insert({
      workspace_id: sess.wsId,
      month,
      check_runs: 1,
      inference_calls: inference ? 1 : 0,
      ceiling: limit,
    });
    if (insErr) {
      if (/duplicate/i.test(insErr.message)) continue; // Row appeared — re-read.
      throw usageError("Recording Advisor usage", insErr);
    }
    return {
      month,
      used: 1,
      limit,
      blocked: 1 >= limit,
      inferenceCalls: inference ? 1 : 0,
    };
  }
  throw new Error("Could not record the Advisor check — please try again.");
}

/**
 * Increments only `inference_calls` for a model call whose Advisor use
 * was already reserved by takeAdvisorUse. Estimate review uses this so
 * one issued estimate counts as one check run and one model call, never
 * as two check runs.
 */
export async function markAdvisorInferenceCall(
  admin: SupabaseClient,
  sess: Sess,
): Promise<AdvisorUsage> {
  const month = currentMonthPrefix();
  const limit = advisorMonthlyCeiling();

  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await loadRow(admin, sess.wsId, month);
    if (!row) {
      throw new Error("Advisor usage was not reserved before the model call.");
    }
    const used = row.check_runs ?? 0;
    const inferenceCalls = row.inference_calls ?? 0;
    const ceiling = row.ceiling ?? limit;
    const nextInferenceCalls = inferenceCalls + 1;
    const { data: updated, error: updErr } = await admin
      .from("advisor_usage_monthly")
      .update({ inference_calls: nextInferenceCalls })
      .eq("workspace_id", sess.wsId)
      .eq("month", month)
      .eq("inference_calls", inferenceCalls)
      .select("check_runs, inference_calls, ceiling");
    if (updErr) throw usageError("Recording Advisor model usage", updErr);
    if (updated && updated.length > 0) {
      return {
        month,
        used,
        limit: ceiling,
        blocked: used >= ceiling,
        inferenceCalls: nextInferenceCalls,
      };
    }
  }
  throw new Error("Could not record the Advisor model call — please try again.");
}

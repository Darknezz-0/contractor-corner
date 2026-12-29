// Advisor checks — deterministic rules plus optional model estimate
// feedback when a server model key is configured. Rules always run; the
// model is an additional, capped suggestion layer and can never change a
// record.
//
// The five checks (ARCHITECTURE.md §10.2):
//   unpaid_invoices   — invoice past due date with balance > 0 (high)
//   cost_overrun      — logged costs ≥ threshold% of approved quote (high)
//   forgotten_expenses — issued estimate has material + labour but no
//                        `other` line and no disposal/dump/travel/delivery
//                        line (medium)
//   missing_material_labour — issued estimate has no material lines at
//                        all, or no labour lines at all (medium)
//   low_margin        — margin implied by the estimate < floor% (medium)
//   drafts_waiting    — v2 follow-up, kept as an alert source (low/medium)
//
// Behaviour rules (all mandatory, §10.3):
// - Triggers are EVENTS, not screens: estimate issued, cost recorded,
//   invoice due date passing with a balance, job marked done. Nothing
//   runs on page load. Dashboard follow-ups are computed from the same
//   data (getDashboard extends them).
// - Suppression is keyed to the frozen document: same job + same check +
//   same document version, once answered, is never raised again. A
//   re-issued estimate is a new version, so the check may run once on it.
// - Wording is always a QUESTION, never an accusation, and every alert
//   says what was checked. Every alert is labelled as a figure from the
//   job's own records, an assumption to check, or a recommendation.
// - Master off switch stops all checks and hides all alerts.
// - No invented numbers, ever. A figure comes from the job, the price
//   book, or the ledger, or it is not stated.
// - At most one Advisor alert highlighted per job per day in the feed
//   (enforced in getDashboard when merging).
//
// DECISION (spec is silent on the formula): "margin implied by the
// estimate's own lines" is computed as (estimate total − costs logged
// on the job so far) / estimate total. It only runs when at least one
// cost is logged — with no costs the margin is undefined, not 100%,
// and no alert is raised. The numbers shown are always the job's own.

import { adminDb, db, dbError, jobTotals } from "@/lib/db/helpers";
import type { Sess } from "@/lib/db/session";
import type { SnapshotLine } from "@/lib/db/types";
import { dollars } from "@/lib/money";
import {
  advisorModelConfigured,
  advisorModelId,
  reviewEstimateWithModel,
  type EstimateFeedback,
} from "@/lib/advisor/model";
import {
  AdvisorLimitError,
  markAdvisorInferenceCall,
  takeAdvisorUse,
} from "@/lib/advisor/usage";

export type AdvisorCheckType =
  | "unpaid_invoices"
  | "cost_overrun"
  | "forgotten_expenses"
  | "missing_material_labour"
  | "low_margin"
  | "drafts_waiting"
  | "underpriced"
  | "estimate_feedback";

export type AdvisorSeverity = "high" | "medium" | "low";
export type AlertState = "open" | "reviewed" | "accounted_for" | "dismissed";
export type Proactiveness = "conservative" | "balanced" | "detailed";
/** Where Advisor-drafted lines get prices: the company's book, or none. */
export type PricingSource = "book" | "none";
export type Surfacing = "important_only" | "important_and_savers" | "everything";

export interface BusinessPrefs {
  check_forgotten_expenses: boolean;
  check_missing_material_labour: boolean;
  check_unpaid_invoices: boolean;
  check_cost_overrun: boolean;
  check_low_margin: boolean;
  margin_floor_percent: number;
  overrun_threshold_percent: number;
  proactiveness: Proactiveness;
  advisor_enabled: boolean;
  pricing_source: PricingSource;
  /** Guided setup (Dec 29, 2026): comma-joined business type ids. */
  business_types: string;
  service_area: string;
  service_zip: string;
  /** Internal material markup %. Office only — strip before field. */
  material_markup_percent: number;
  guided_setup_completed_at: string | null;
}

export interface AccountPrefs {
  surfacing: Surfacing;
}

export const DEFAULT_BUSINESS_PREFS: BusinessPrefs = {
  check_forgotten_expenses: true,
  check_missing_material_labour: true,
  check_unpaid_invoices: true,
  check_cost_overrun: true,
  check_low_margin: true,
  margin_floor_percent: 20,
  overrun_threshold_percent: 100,
  proactiveness: "balanced",
  advisor_enabled: true,
  pricing_source: "book",
  business_types: "",
  service_area: "",
  service_zip: "",
  material_markup_percent: 20,
  guided_setup_completed_at: null,
};

export const DEFAULT_ACCOUNT_PREFS: AccountPrefs = {
  surfacing: "important_only",
};

export interface AdvisorAlert {
  id: number;
  workspace_id: number;
  job_id: number | null;
  check_type: AdvisorCheckType;
  document_id: number | null;
  severity: AdvisorSeverity;
  state: AlertState;
  figures: Record<string, unknown>;
  message: string;
  created_at: string;
}

export async function loadBusinessPrefs(sess: Sess): Promise<BusinessPrefs> {
  const { data, error } = await adminDb()
    .from("advisor_business_preferences")
    .select("*")
    .eq("workspace_id", sess.wsId)
    .maybeSingle();
  if (error) throw dbError("Loading Advisor settings", error);
  if (!data) return { ...DEFAULT_BUSINESS_PREFS };
  const row = data as Partial<BusinessPrefs>;
  const merged = { ...DEFAULT_BUSINESS_PREFS, ...row };
  merged.material_markup_percent = Math.max(
    0,
    Math.min(200, Math.round(Number(merged.material_markup_percent) || 20)),
  );
  return merged;
}

export async function loadAccountPrefs(sess: Sess): Promise<AccountPrefs> {
  const { data, error } = await adminDb()
    .from("advisor_account_preferences")
    .select("*")
    .eq("account_id", sess.accountId)
    .maybeSingle();
  if (error) throw dbError("Loading your Advisor settings", error);
  if (!data) return { ...DEFAULT_ACCOUNT_PREFS };
  return { ...DEFAULT_ACCOUNT_PREFS, ...(data as Partial<AccountPrefs>) };
}

/** True when the master switch is on (defaults to on). */
export async function advisorEnabled(sess: Sess): Promise<boolean> {
  return (await loadBusinessPrefs(sess)).advisor_enabled;
}

function alertKeyMatches(
  a: AdvisorAlert,
  jobId: number | null,
  checkType: AdvisorCheckType,
  documentId: number | null,
): boolean {
  return (
    a.job_id === jobId &&
    a.check_type === checkType &&
    (a.document_id ?? null) === (documentId ?? null)
  );
}

export async function listAlertsForJob(
  sess: Sess,
  jobId: number,
): Promise<AdvisorAlert[]> {
  const { data, error } = await adminDb()
    .from("advisor_alerts")
    .select("*")
    .eq("workspace_id", sess.wsId)
    .eq("job_id", jobId)
    .order("id", { ascending: false });
  if (error) throw dbError("Loading Advisor alerts", error);
  return ((data ?? []) as AdvisorAlert[]).map(normalizeAlert);
}

export async function listOpenAlerts(sess: Sess): Promise<AdvisorAlert[]> {
  const { data, error } = await adminDb()
    .from("advisor_alerts")
    .select("*")
    .eq("workspace_id", sess.wsId)
    .eq("state", "open")
    .order("id", { ascending: false });
  if (error) throw dbError("Loading Advisor alerts", error);
  return ((data ?? []) as AdvisorAlert[]).map(normalizeAlert);
}

function normalizeAlert(a: AdvisorAlert): AdvisorAlert {
  return {
    ...a,
    figures:
      typeof a.figures === "string"
        ? (JSON.parse(a.figures) as Record<string, unknown>)
        : ((a.figures ?? {}) as Record<string, unknown>),
  };
}

/**
 * Raises an alert unless one already exists for the same
 * (job, check, document): an OPEN one is never duplicated, and an
 * ANSWERED one (reviewed / accounted for / dismissed) is never raised
 * again for that document version. Returns the alert, or null when
 * suppressed. The master switch is checked by the caller.
 */
export async function raiseAlert(
  sess: Sess,
  args: {
    jobId: number | null;
    checkType: AdvisorCheckType;
    documentId: number | null;
    severity: AdvisorSeverity;
    message: string;
    figures: Record<string, unknown>;
  },
): Promise<AdvisorAlert | null> {
  const { data, error } = await adminDb()
    .from("advisor_alerts")
    .select("*")
    .eq("workspace_id", sess.wsId)
    .eq("check_type", args.checkType)
    .order("id", { ascending: false });
  if (error) throw dbError("Checking Advisor alerts", error);
  const existing = ((data ?? []) as AdvisorAlert[]).filter((a) =>
    alertKeyMatches(a, args.jobId, args.checkType, args.documentId),
  );
  if (existing.some((a) => a.state === "open")) return null;
  if (existing.some((a) => a.state !== "open")) return null; // Answered: never again.
  const { data: inserted, error: insErr } = await adminDb()
    .from("advisor_alerts")
    .insert({
      workspace_id: sess.wsId,
      job_id: args.jobId,
      check_type: args.checkType,
      document_id: args.documentId,
      severity: args.severity,
      state: "open",
      figures: args.figures,
      message: args.message,
    })
    .select("*")
    .single();
  if (insErr) throw dbError("Raising the Advisor alert", insErr);
  return normalizeAlert(inserted as AdvisorAlert);
}

/** True when an answered alert already covers this (job, check, document). */
export async function isSuppressed(
  sess: Sess,
  jobId: number | null,
  checkType: AdvisorCheckType,
  documentId: number | null,
): Promise<boolean> {
  const { data, error } = await adminDb()
    .from("advisor_alerts")
    .select("state, job_id, check_type, document_id")
    .eq("workspace_id", sess.wsId)
    .eq("check_type", checkType)
    .neq("state", "open");
  if (error) throw dbError("Checking Advisor alerts", error);
  return ((data ?? []) as AdvisorAlert[]).some((a) =>
    alertKeyMatches(a, jobId, checkType, documentId),
  );
}


// --- Underpricing vs the business's own price book ---
// A line priced below the active price book's price for the same item
// (matched by normalized description) is flagged with the shortfall —
// figures come only from the estimate and the price book, never from
// outside "typical" ranges. Office-only surface (alerts quote money).

export interface PriceBookEntry {
  description: string;
  unitPriceCents: number;
  kind: string;
}

export interface UnderpricedLine {
  description: string;
  qty: number;
  estimateUnitCents: number;
  bookUnitCents: number;
  shortfallCents: number;
}

function normalizeDesc(d: string): string {
  return d.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function findUnderpricedLines(
  lines: SnapshotLine[],
  book: PriceBookEntry[],
): UnderpricedLine[] {
  const byDesc = new Map<string, PriceBookEntry>();
  for (const entry of book) {
    if (entry.unitPriceCents > 0) byDesc.set(normalizeDesc(entry.description), entry);
  }
  const out: UnderpricedLine[] = [];
  for (const line of lines) {
    const entry = byDesc.get(normalizeDesc(line.description));
    if (!entry) continue;
    if (line.unit_price_cents >= entry.unitPriceCents) continue;
    out.push({
      description: line.description,
      qty: line.qty,
      estimateUnitCents: line.unit_price_cents,
      bookUnitCents: entry.unitPriceCents,
      shortfallCents: Math.round((entry.unitPriceCents - line.unit_price_cents) * line.qty),
    });
  }
  return out;
}

async function loadActivePriceBook(sess: Sess): Promise<PriceBookEntry[]> {
  try {
    const { data: books } = await adminDb()
      .from("price_books")
      .select("id")
      .eq("workspace_id", sess.wsId)
      .eq("is_active", true)
      .limit(1);
    const bookId = (books?.[0] as { id: number } | undefined)?.id;
    if (!bookId) return [];
    const { data: items } = await adminDb()
      .from("price_book_items")
      .select("description, unit_price_cents, kind")
      .eq("price_book_id", bookId)
      .eq("workspace_id", sess.wsId);
    return ((items ?? []) as { description: string; unit_price_cents: number; kind: string }[]).map(
      (i) => ({ description: i.description, unitPriceCents: i.unit_price_cents, kind: i.kind }),
    );
  } catch {
    return [];
  }
}

const EXPENSE_WORDS = /disposal|dump|travel|deliver|haul|trip|mileage/i;

/**
 * Reserves one counted Advisor use when below the ceiling. At the ceiling
 * (or if usage recording fails) returns false: rules still run, but no
 * model call may be made.
 */
async function reserveAdvisorUse(sess: Sess): Promise<boolean> {
  try {
    await takeAdvisorUse(adminDb(), sess);
    return true;
  } catch (error) {
    if (error instanceof AdvisorLimitError) return false;
    return false;
  }
}

async function hasEstimateFeedbackAlert(
  sess: Sess,
  jobId: number,
  documentId: number,
): Promise<boolean> {
  const { data, error } = await adminDb()
    .from("advisor_alerts")
    .select("id")
    .eq("workspace_id", sess.wsId)
    .eq("job_id", jobId)
    .eq("check_type", "estimate_feedback")
    .eq("document_id", documentId)
    .limit(1);
  if (error) throw dbError("Checking Advisor estimate feedback", error);
  return Boolean(data && data.length > 0);
}

async function loadEstimateJobContext(
  sess: Sess,
  jobId: number,
): Promise<{ title: string | null; description: string | null }> {
  try {
    const client = await db();
    const { data, error } = await client
      .from("jobs")
      .select("title, description")
      .eq("id", jobId)
      .eq("workspace_id", sess.wsId)
      .maybeSingle();
    if (error || !data) return { title: null, description: null };
    const job = data as { title?: unknown; description?: unknown };
    return {
      title: typeof job.title === "string" ? job.title : null,
      description:
        typeof job.description === "string" ? job.description : null,
    };
  } catch {
    return { title: null, description: null };
  }
}

function estimateFeedbackSeverity(
  feedback: EstimateFeedback,
): AdvisorSeverity {
  if (feedback.suggestions.some((s) => s.severity === "high")) return "high";
  if (feedback.suggestions.some((s) => s.severity === "medium")) return "medium";
  return "low";
}

function estimateFeedbackMessage(feedback: EstimateFeedback): string {
  const suggestions = feedback.suggestions
    .map(
      (s, index) =>
        `${index + 1}) ${s.suggestion} Reason: ${s.reason} Basis: ${s.basis.replace("_", " ")}.`,
    )
    .join(" ");
  return (
    `Estimate feedback: ${feedback.summary} Suggestions to check: ${suggestions} ` +
    "Checked: the frozen estimate lines and the job details provided. " +
    "These are suggestions only — nothing was changed."
  ).slice(0, 1_800);
}

/**
 * The three estimate checks, run against the FROZEN copy when an
 * estimate is issued. `lines` and `totalCents` come from the frozen
 * document, never from the live line items (which may change later).
 *
 * Monthly ceiling: one issued estimate is one Advisor use. At the
 * ceiling the rules below still run, but no model call is made. When a
 * model is configured and this use was counted, one model review may run
 * and increments `inference_calls` without counting a second check run.
 */
export async function runEstimateChecks(
  sess: Sess,
  jobId: number,
  documentId: number,
  lines: SnapshotLine[],
  totalCents: number,
): Promise<AdvisorAlert[]> {
  const prefs = await loadBusinessPrefs(sess);
  if (!prefs.advisor_enabled) return [];
  const usageCounted = await reserveAdvisorUse(sess);
  const raised: AdvisorAlert[] = [];
  const hasMaterial = lines.some((l) => l.kind === "material");
  const hasLabour = lines.some((l) => l.kind === "labor");
  const hasOther = lines.some((l) => l.kind === "other");
  const mentionsExpense = lines.some((l) => EXPENSE_WORDS.test(l.description));

  if (prefs.check_missing_material_labour && (!hasMaterial || !hasLabour)) {
    const missing = !hasMaterial && !hasLabour
      ? "materials or labour"
      : !hasMaterial
        ? "materials"
        : "labour";
    const alert = await raiseAlert(sess, {
      jobId,
      checkType: "missing_material_labour",
      documentId,
      severity: "medium",
      message:
        `This estimate has no ${missing} lines on it — is that right for this job? ` +
        `Checked: the frozen estimate lines.`,
      figures: { totalCents, hasMaterial, hasLabour, lineCount: lines.length },
    });
    if (alert) raised.push(alert);
  }

  if (
    prefs.check_forgotten_expenses &&
    hasMaterial &&
    hasLabour &&
    !hasOther &&
    !mentionsExpense
  ) {
    const alert = await raiseAlert(sess, {
      jobId,
      checkType: "forgotten_expenses",
      documentId,
      severity: "medium",
      message:
        "Have you accounted for disposal, travel or delivery on this estimate? " +
        "Checked: no expense line on this estimate.",
      figures: { totalCents, lineCount: lines.length },
    });
    if (alert) raised.push(alert);
  }

  if (prefs.check_low_margin) {
    // Margin from the job's own figures only: (estimate − costs logged
    // so far) / estimate. No costs logged yet → undefined, no alert.
    const totals = await jobTotals(sess, jobId);
    if (totals.costCents > 0 && totalCents > 0) {
      const marginPct = ((totalCents - totals.costCents) / totalCents) * 100;
      if (marginPct < prefs.margin_floor_percent) {
        const alert = await raiseAlert(sess, {
          jobId,
          checkType: "low_margin",
          documentId,
          severity: "medium",
          message:
            `This estimate leaves about ${Math.round(marginPct)}% after the ${dollars(totals.costCents)} ` +
            `in costs logged so far — below the ${prefs.margin_floor_percent}% level you set. ` +
            `Worth a second look before it goes out? Checked: the estimate total against logged costs.`,
          figures: {
            totalCents,
            costCents: totals.costCents,
            marginPercent: Math.round(marginPct * 10) / 10,
            floorPercent: prefs.margin_floor_percent,
          },
        });
        if (alert) raised.push(alert);
      }
    }
  }

  if (prefs.check_low_margin) {
    // Priced below your own price book? Compare each line to the
    // active book; flag the total shortfall with the lines named.
    const book = await loadActivePriceBook(sess);
    const under = findUnderpricedLines(lines, book);
    if (under.length > 0) {
      const shortfall = under.reduce((sum, u) => sum + u.shortfallCents, 0);
      const named = under
        .slice(0, 3)
        .map((u) => `"${u.description}" at ${dollars(u.estimateUnitCents)} vs your price book's ${dollars(u.bookUnitCents)}`)
        .join("; ");
      const alert = await raiseAlert(sess, {
        jobId,
        checkType: "underpriced",
        documentId,
        severity: "medium",
        message:
          `This estimate looks priced below your level: ${named}` +
          `${under.length > 3 ? ` and ${under.length - 3} more line(s)` : ""} — ` +
          `about ${dollars(shortfall)} under your own price book in total. ` +
          `Deliberate discount, or worth fixing before it goes out? ` +
          `Checked: estimate lines against your active price book.`,
        figures: { totalCents, shortfallCents: shortfall, underpricedLines: under },
      });
      if (alert) raised.push(alert);
    }
  }

  const modelFeedbackEnabled =
    prefs.check_missing_material_labour || prefs.check_forgotten_expenses;
  if (usageCounted && modelFeedbackEnabled && advisorModelConfigured()) {
    try {
      const alreadyReviewed = await hasEstimateFeedbackAlert(
        sess,
        jobId,
        documentId,
      );
      if (!alreadyReviewed) {
        const jobContext = await loadEstimateJobContext(sess, jobId);
        // Count the actual model call before making it. The check run was
        // already counted above, so this increments inference_calls only.
        await markAdvisorInferenceCall(adminDb(), sess);
        const feedback = await reviewEstimateWithModel({
          jobTitle: jobContext.title,
          jobDescription: jobContext.description,
          trade: sess.workspace.trade,
          lines,
          totalCents,
        });
        if (feedback && feedback.suggestions.length > 0) {
          const alert = await raiseAlert(sess, {
            jobId,
            checkType: "estimate_feedback",
            documentId,
            severity: estimateFeedbackSeverity(feedback),
            message: estimateFeedbackMessage(feedback),
            figures: {
              source: "model",
              model: advisorModelId(),
              summary: feedback.summary,
              suggestions: feedback.suggestions,
              totalCents,
              lineCount: lines.length,
            },
          });
          if (alert) raised.push(alert);
        }
      }
    } catch {
      // Model feedback is advisory only. Rules alerts already raised stay
      // raised, and issuing the estimate is never blocked by this section.
    }
  }

  return raised;
}

/**
 * The overrun check, run when a cost is recorded (and from the dashboard).
 *
 * Monthly ceiling: with the default `recordUse: true` this is one Advisor
 * use when below the ceiling. At the ceiling this rules-only check still
 * runs without consuming another counted use. The dashboard re-check
 * passes { recordUse: false } and never consumes the budget.
 */
export async function runOverrunCheck(
  sess: Sess,
  jobId: number,
  opts?: { recordUse?: boolean },
): Promise<AdvisorAlert | null> {
  const prefs = await loadBusinessPrefs(sess);
  if (!prefs.advisor_enabled || !prefs.check_cost_overrun) return null;
  if (opts?.recordUse !== false) {
    await reserveAdvisorUse(sess);
  }
  const totals = await jobTotals(sess, jobId);
  if (totals.quoteCents <= 0 || totals.costCents <= 0) return null;
  const pct = (totals.costCents / totals.quoteCents) * 100;
  if (pct < prefs.overrun_threshold_percent) return null;
  const client = await db();
  const { data: job } = await client
    .from("jobs")
    .select("title")
    .eq("id", jobId)
    .eq("workspace_id", sess.wsId)
    .maybeSingle();
  return raiseAlert(sess, {
    jobId,
    checkType: "cost_overrun",
    documentId: null,
    severity: "high",
    message:
      `Costs on "${(job as { title?: string } | null)?.title ?? "this job"}" have reached ` +
      `${dollars(totals.costCents)} against a ${dollars(totals.quoteCents)} quote ` +
      `(${Math.round(pct)}%). Is the quote still covering the work? ` +
      `Checked: logged costs against the approved quote.`,
    figures: {
      costCents: totals.costCents,
      quoteCents: totals.quoteCents,
      percentOfQuote: Math.round(pct * 10) / 10,
      thresholdPercent: prefs.overrun_threshold_percent,
    },
  });
}

/**
 * Counts consecutive dismissals of one check type (most recent answers
 * first). Three in a row → the UI should prompt ONCE to turn that check
 * off in Setup (a suggestion, never a silent settings change).
 */
export async function consecutiveDismissals(
  sess: Sess,
  checkType: AdvisorCheckType,
): Promise<number> {
  const { data, error } = await adminDb()
    .from("advisor_alerts")
    .select("state")
    .eq("workspace_id", sess.wsId)
    .eq("check_type", checkType)
    .neq("state", "open")
    .order("id", { ascending: false })
    .limit(3);
  if (error) throw dbError("Checking Advisor alerts", error);
  let count = 0;
  for (const row of (data ?? []) as { state: string }[]) {
    if (row.state === "dismissed") count++;
    else break;
  }
  return count;
}

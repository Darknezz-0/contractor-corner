// Advisor preference + alert actions.
// New in the standalone (v2 had no preferences, no alerts, no checks).
//
// - getAdvisorPreferences: business prefs (office-editable) + the
//   caller's own account prefs (surfacing). Defaults when no rows exist.
// - saveAdvisorBusinessPreferences: office only. Includes the master
//   off switch (`advisor_enabled`), which stops all checks and hides
//   all alerts.
// - saveAdvisorAccountPreferences: the caller edits their OWN surfacing
//   only. It changes highlighting, never whether an alert exists.
// - saveAdvisorQuestionnaire: the trimmed one-screen questionnaire
//   shown after business creation, creator (owner) only, skippable in
//   one tap with defaults applied. Joiners skip it and inherit the
//   business settings.
// - answerAdvisorAlert: Review / Already accounted for / Dismiss.
//   Answering is a business-level act — who answered and how is
//   recorded on the alert row, and a job event (`advisor_alert_answered`)
//   is written when the alert is job-scoped. The event write is
//   best-effort: if the migration's job_events enum does not include
//   `advisor_alert_answered` yet, the answer is still recorded on the
//   alert row (the source of truth) — see BACKEND.md.
// - Dismissing a category three times in a row returns
//   `suggestDisableCheck` so the UI can prompt ONCE to turn that check
//   off in Setup (a suggestion, never a silent settings change).
// - listAdvisorAlerts: open + answered alerts for the Setup section.

"use server";

import { z } from "zod";
import { adminDb, dbError, logEvent } from "@/lib/db/helpers";
import { requireOffice, requireSess, workspaceFeatures } from "@/lib/db/session";
import {
  getAdvisorUsage as readAdvisorUsage,
} from "@/lib/advisor/usage";
import {
  consecutiveDismissals,
  loadAccountPrefs,
  loadBusinessPrefs,
  type AdvisorCheckType,
  type AlertState,
  type BusinessPrefs,
  type Proactiveness,
  type Surfacing,
} from "@/lib/advisor/checks";
import {
  BUSINESS_TYPES,
  buildExampleEstimate,
  businessTypeLabels,
  clampMarkupPercent,
  missingStarterItems,
  validServiceZip,
} from "@/lib/advisor/guided-setup";
import { STARTER_BOOK_NAME } from "@/lib/features";

export async function getAdvisorPreferences() {
  const sess = await requireSess();
  const business = await loadBusinessPrefs(sess);
  const account = await loadAccountPrefs(sess);
  // Markup is internal/office only — field never receives the real value.
  if (sess.role !== "office") business.material_markup_percent = 20;
  return { business, account, isOwner: sess.isOwner };
}

const businessPrefsRequest = z.object({
  check_forgotten_expenses: z.boolean(),
  check_missing_material_labour: z.boolean(),
  check_unpaid_invoices: z.boolean(),
  check_cost_overrun: z.boolean(),
  check_low_margin: z.boolean(),
  margin_floor_percent: z.number().int().min(0).max(100),
  overrun_threshold_percent: z.number().int().min(1).max(1000),
  proactiveness: z.enum(["conservative", "balanced", "detailed"]),
  advisor_enabled: z.boolean(),
  pricing_source: z.enum(["book", "none"]).default("book"),
});

/** Saves the business-wide Advisor settings. Office only. */
export async function saveAdvisorBusinessPreferences(
  input: z.infer<typeof businessPrefsRequest>,
) {
  const args = businessPrefsRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const admin = adminDb();
  const { error } = await admin.from("advisor_business_preferences").upsert(
    { workspace_id: sess.wsId, ...args, updated_at: new Date().toISOString() },
    { onConflict: "workspace_id" },
  );
  if (error) throw dbError("Saving the Advisor settings", error);
  return { ok: true as const };
}

const accountPrefsRequest = z.object({
  surfacing: z.enum(["important_only", "important_and_savers", "everything"]),
});

/** Saves the caller's own surfacing preference. */
export async function saveAdvisorAccountPreferences(
  input: z.infer<typeof accountPrefsRequest>,
) {
  const args = accountPrefsRequest.parse(input);
  const sess = await requireSess();
  const admin = adminDb();
  const { error } = await admin.from("advisor_account_preferences").upsert(
    {
      workspace_id: sess.wsId,
      account_id: sess.accountId,
      surfacing: args.surfacing,
    },
    { onConflict: "account_id" },
  );
  if (error) throw dbError("Saving your Advisor settings", error);
  return { ok: true as const };
}

const questionnaireRequest = z.object({
  checks: z.object({
    forgotten_expenses: z.boolean(),
    missing_material_labour: z.boolean(),
    unpaid_invoices: z.boolean(),
    cost_overrun: z.boolean(),
    low_margin: z.boolean(),
  }),
  surfacing: z.enum(["important_only", "important_and_savers", "everything"]),
  proactiveness: z.enum(["conservative", "balanced", "detailed"]),
  margin_floor_percent: z.number().int().min(0).max(100).default(20),
});

/**
 * The trimmed questionnaire (one screen, after business creation,
 * creator only). "Use these settings" saves them; "Skip — use
 * defaults" calls this with the defaults. Joiners never see it.
 */
export async function saveAdvisorQuestionnaire(
  input: z.infer<typeof questionnaireRequest>,
) {
  const args = questionnaireRequest.parse(input);
  const sess = await requireSess();
  if (!sess.isOwner) {
    throw new Error("Only the business owner answers the setup questions.");
  }
  const existing = await loadBusinessPrefs(sess).catch(() => null);
  const business: BusinessPrefs = {
    ...(existing ?? {
      business_types: "",
      service_area: "",
      service_zip: "",
      material_markup_percent: 20,
      guided_setup_completed_at: null,
    }),
    check_forgotten_expenses: args.checks.forgotten_expenses,
    check_missing_material_labour: args.checks.missing_material_labour,
    check_unpaid_invoices: args.checks.unpaid_invoices,
    check_cost_overrun: args.checks.cost_overrun,
    check_low_margin: args.checks.low_margin,
    margin_floor_percent: args.margin_floor_percent,
    overrun_threshold_percent: 100,
    proactiveness: args.proactiveness as Proactiveness,
    advisor_enabled: true,
    pricing_source: "book",
  };
  const admin = adminDb();
  const { error: bizErr } = await admin
    .from("advisor_business_preferences")
    .upsert(
      { workspace_id: sess.wsId, ...business, updated_at: new Date().toISOString() },
      { onConflict: "workspace_id" },
    );
  if (bizErr) throw dbError("Saving the Advisor settings", bizErr);
  const { error: accErr } = await admin
    .from("advisor_account_preferences")
    .upsert(
      {
        workspace_id: sess.wsId,
        account_id: sess.accountId,
        surfacing: args.surfacing as Surfacing,
      },
      { onConflict: "account_id" },
    );
  if (accErr) throw dbError("Saving your Advisor settings", accErr);
  return { ok: true as const };
}

const answerAlertRequest = z.object({
  alertId: z.number().int(),
  state: z.enum(["reviewed", "accounted_for", "dismissed"]),
});

/**
 * Answers an open alert. The alert row records who answered, how, and
 * when; a job event is written when the alert is job-scoped. Once
 * answered, the same job + check + document version is never raised
 * again.
 */
export async function answerAdvisorAlert(input: z.infer<typeof answerAlertRequest>) {
  const args = answerAlertRequest.parse(input);
  const sess = await requireSess();
  // Alerts quote balances, costs and margins — office only, like the
  // Money tab they surface on.
  requireOffice(sess);
  const admin = adminDb();
  const { data: row, error } = await admin
    .from("advisor_alerts")
    .select("*")
    .eq("id", args.alertId)
    .eq("workspace_id", sess.wsId)
    .maybeSingle();
  if (error) throw dbError("Loading the alert", error);
  if (!row) throw new Error("That alert is gone.");
  const alert = row as {
    id: number;
    job_id: number | null;
    check_type: AdvisorCheckType;
    state: string;
  };
  if (alert.state !== "open") {
    throw new Error("That alert was already answered.");
  }
  const { error: updErr } = await admin
    .from("advisor_alerts")
    .update({
      state: args.state as AlertState,
      answered_by: sess.accountId,
      answered_at: new Date().toISOString(),
    })
    .eq("id", alert.id);
  if (updErr) throw dbError("Answering the alert", updErr);
  if (alert.job_id != null) {
    // Best-effort: the answer is already recorded on the alert row.
    // If the migration's job_events enum lacks the new type, this throws
    // and is swallowed here on purpose (see header note).
    try {
      await logEvent(
        sess,
        alert.job_id,
        "advisor_alert_answered",
        `Advisor alert answered (${args.state}) by ${sess.actorName}`,
      );
    } catch (e) {
      console.error("Advisor answer event could not be logged:", e);
    }
  }
  const disableableChecks: AdvisorCheckType[] = [
    "forgotten_expenses",
    "missing_material_labour",
    "unpaid_invoices",
    "cost_overrun",
    "low_margin",
  ];
  const suggestDisableCheck =
    args.state === "dismissed" &&
    disableableChecks.includes(alert.check_type) &&
    (await consecutiveDismissals(sess, alert.check_type).catch(() => 0)) >= 3
      ? alert.check_type
      : null;
  return { ok: true as const, suggestDisableCheck };
}

/**
 * Open + recently answered alerts for the Setup Advisor section.
 * Field accounts get an empty list — alert messages/figures quote
 * money, and field sees no money.
 */
export async function listAdvisorAlerts() {
  const sess = await requireSess();
  if (!workspaceFeatures(sess.workspace).advisorAlerts) {
    return { alerts: [], advisorEnabled: false };
  }
  if (sess.role !== "office") {
    const prefs = await loadBusinessPrefs(sess);
    return { alerts: [], advisorEnabled: prefs.advisor_enabled };
  }
  const { data, error } = await adminDb()
    .from("advisor_alerts")
    .select("*")
    .eq("workspace_id", sess.wsId)
    .order("id", { ascending: false })
    .limit(50);
  if (error) throw dbError("Loading Advisor alerts", error);
  const prefs = await loadBusinessPrefs(sess);
  return {
    alerts: ((data ?? []) as {
      id: number;
      job_id: number | null;
      check_type: string;
      document_id: number | null;
      severity: string;
      state: string;
      figures: Record<string, unknown> | string;
      message: string;
      created_at: string;
    }[]).map((a) => ({
      id: a.id,
      jobId: a.job_id,
      checkType: a.check_type,
      documentId: a.document_id,
      severity: a.severity,
      state: a.state,
      figures:
        typeof a.figures === "string"
          ? (JSON.parse(a.figures) as Record<string, unknown>)
          : a.figures,
      message: a.message,
      createdAt:
        typeof a.created_at === "string" ? a.created_at : new Date(a.created_at).toISOString(),
    })),
    advisorEnabled: prefs.advisor_enabled,
  };
}

/**
 * Guided Advisor setup (Rob, Dec 29, 2026): business type/trades,
 * service area/ZIP, internal material markup, example preview.
 * Office only — markup never reaches field or customers.
 */
export async function getGuidedAdvisorSetup() {
  const sess = await requireSess();
  requireOffice(sess);
  const prefs = await loadBusinessPrefs(sess);
  const businessTypes = prefs.business_types
    ? prefs.business_types.split(",").filter(Boolean)
    : [];
  return {
    businessTypes,
    serviceArea: prefs.service_area,
    serviceZip: prefs.service_zip,
    markupPercent: prefs.material_markup_percent,
    completedAt: prefs.guided_setup_completed_at,
    trade: sess.workspace.trade ?? "",
    example: buildExampleEstimate(businessTypes, prefs.material_markup_percent),
  };
}

const guidedSetupRequest = z.object({
  businessTypes: z.array(z.string().max(40)).max(12),
  otherTrade: z.string().max(80).default(""),
  serviceArea: z.string().max(120).default(""),
  serviceZip: z.string().max(10).default(""),
  markupPercent: z.number().min(0).max(200).default(20),
});

export async function saveGuidedAdvisorSetup(
  input: z.infer<typeof guidedSetupRequest>,
) {
  const args = guidedSetupRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const validIds = new Set(BUSINESS_TYPES.map((t) => t.id));
  const businessTypes = [...new Set(args.businessTypes.filter((id) => validIds.has(id)))];
  if (!validServiceZip(args.serviceZip)) {
    throw new Error("ZIP should be 5 digits (or leave it blank).");
  }
  const markupPercent = clampMarkupPercent(args.markupPercent);
  const admin = adminDb();
  const now = new Date().toISOString();
  const { error } = await admin.from("advisor_business_preferences").upsert(
    {
      workspace_id: sess.wsId,
      business_types: businessTypes.join(","),
      service_area: args.serviceArea.trim(),
      service_zip: args.serviceZip.trim(),
      material_markup_percent: markupPercent,
      guided_setup_completed_at: now,
      updated_at: now,
    },
    { onConflict: "workspace_id" },
  );
  if (error) throw dbError("Saving the guided setup", error);

  // Workspace trade label follows the picks (other text appended).
  const labels = businessTypeLabels(businessTypes);
  if (args.otherTrade.trim()) labels.push(args.otherTrade.trim());
  if (labels.length > 0) {
    await admin
      .from("workspaces")
      .update({ trade: labels.join(", ").slice(0, 200) })
      .eq("id", sess.wsId)
      .then(() => undefined);
  }

  // Seed/merge starter price book for chosen types: insert only
  // missing descriptions, never overwrite edited prices.
  let seeded = 0;
  try {
    const { data: books } = await admin
      .from("price_books")
      .select("id")
      .eq("workspace_id", sess.wsId)
      .eq("is_active", true)
      .limit(1);
    let bookId = ((books ?? [])[0] as { id: number } | undefined)?.id;
    if (!bookId) {
      const { data: book } = await admin
        .from("price_books")
        .insert({ workspace_id: sess.wsId, version: 1, name: STARTER_BOOK_NAME, is_active: true })
        .select("id")
        .single();
      bookId = (book as { id: number } | null)?.id;
    }
    if (bookId) {
      const { data: items } = await admin
        .from("price_book_items")
        .select("description")
        .eq("price_book_id", bookId)
        .eq("workspace_id", sess.wsId);
      const existing = ((items ?? []) as { description: string }[]).map(
        (i) => i.description,
      );
      for (const item of missingStarterItems(businessTypes, existing)) {
        const { error: itemErr } = await admin.from("price_book_items").insert({
          workspace_id: sess.wsId,
          price_book_id: bookId,
          description: item.description,
          unit: item.unit,
          unit_price_cents: item.unitPriceCents,
          kind: item.kind,
        });
        if (!itemErr) seeded++;
      }
    }
  } catch {
    // Seeding is a convenience; setup itself already saved.
  }

  return {
    ok: true as const,
    seeded,
    example: buildExampleEstimate(businessTypes, markupPercent),
  };
}

/**
 * This month's Advisor usage for the Setup section: how many of the 50
 * monthly checks are used, and whether the ceiling is reached. Read-only.
 */
export async function getAdvisorUsage() {
  const sess = await requireSess();
  return readAdvisorUsage(adminDb(), sess);
}

// Shared backend helpers — the standalone port of the 17 helpers in
// v2 actions.ts (lines 34–664). Behaviour is preserved exactly unless a
// CHANGE is marked. All queries are explicitly scoped to the caller's
// workspace_id; RLS is the backstop, not the only layer.
//
// Client choice: normal reads/writes use the caller's RLS-scoped server
// client; INSERT-only tables (ledger_entries, job_events, documents,
// sync_outbox, sync_refs, sync_conflicts, workspace_counters,
// advisor_alerts) go through the service-role client, because RLS
// forbids direct client inserts on them (ARCHITECTURE.md §5).

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createServerSupabaseClient,
  createServiceSupabaseClient,
} from "@/lib/supabase/server";
import { monthPrefixChicago, statusLabel, todayStrChicago } from "@/lib/money";
import { advisorAdapter } from "@/lib/adapters/advisor";
import { takeAdvisorUse } from "@/lib/advisor/usage";
import { matchPriceBook, type PriceBookEntry } from "@/lib/advisor/price-match";
import {
  applyMarkupToSuggestedRange,
  businessTypeLabels,
  clampMarkupPercent,
} from "@/lib/advisor/guided-setup";
import { normalizedItemKey } from "@/lib/advisor/dedupe";
import { advisorCheckedSummary, completenessQuestions, selfCheckDrafts, type DraftLineLike } from "@/lib/advisor/thorough";
import { storageAdapter } from "@/lib/adapters/storage";
import { sanitizePhoto } from "@/lib/photo-sanitize";
import type { Sess } from "./session";
import { workspaceFreeJobLimit, workspaceIsPaid } from "./session";
import type {
  CostRow,
  CustomerRow,
  DocumentRow,
  InvoiceRow,
  JobRow,
  JobStatus,
  LedgerType,
  LineItemRow,
  PhotoKind,
  SnapshotLine,
} from "./types";

export const JOB_STATUSES = [
  "lead",
  "quoted",
  "scheduled",
  "in_progress",
  "done",
  "invoiced",
  "paid",
  "cancelled",
] as const;

// Forward steps AND honest back-steps: mistakes and changed minds are
// normal, so a job can step back (quoted -> lead, done -> in progress)
// or be cancelled from any working stage. Money stages stay guarded:
// invoiced/paid only step between themselves and done, never vanish.
export const TRANSITIONS: Record<JobStatus, JobStatus[]> = {
  lead: ["quoted", "scheduled", "in_progress", "done", "cancelled"],
  quoted: ["scheduled", "in_progress", "done", "lead", "cancelled"],
  scheduled: ["in_progress", "done", "quoted", "lead", "cancelled"],
  in_progress: ["done", "scheduled", "quoted", "cancelled"],
  done: ["invoiced", "in_progress", "scheduled", "quoted", "cancelled"],
  invoiced: ["paid", "done", "in_progress"],
  // A paid job can step back to invoiced when a refund reopens a balance.
  paid: ["invoiced", "done"],
  cancelled: ["lead", "quoted", "scheduled"],
};

/** Throw a plain-language error from a Supabase failure. */
export function dbError(action: string, error: { message: string } | null): Error {
  return new Error(`${action} failed: ${error?.message ?? "unknown database error"}`);
}

/** The caller's RLS-scoped client (normal CRUD). */
export async function db(): Promise<SupabaseClient> {
  return createServerSupabaseClient();
}

/** The service-role client (INSERT-only tables, Storage admin). */
export function adminDb(): SupabaseClient {
  return createServiceSupabaseClient();
}

export async function getJobRow(sess: Sess, jobId: number): Promise<JobRow> {
  const client = await db();
  const { data, error } = await client
    .from("jobs")
    .select("*")
    .eq("id", jobId)
    .eq("workspace_id", sess.wsId)
    .maybeSingle();
  if (error) throw dbError("Loading the job", error);
  if (!data) throw new Error("Job not found.");
  return data as JobRow;
}

export async function jobTotals(sess: Sess, jobId: number) {
  const client = await db();
  const { data: items, error: iErr } = await client
    .from("line_items")
    .select("*")
    .eq("job_id", jobId)
    .eq("workspace_id", sess.wsId);
  if (iErr) throw dbError("Loading line items", iErr);
  const { data: jobCosts, error: cErr } = await client
    .from("costs")
    .select("*")
    .eq("job_id", jobId)
    .eq("workspace_id", sess.wsId);
  if (cErr) throw dbError("Loading costs", cErr);
  const rows = (items ?? []) as LineItemRow[];
  const costs = (jobCosts ?? []) as CostRow[];
  const quoteCents = rows
    .filter((i) => i.status === "approved")
    .reduce((s, i) => s + Math.round(Number(i.qty) * i.unit_price_cents), 0);
  const draftCents = rows
    .filter((i) => i.status === "draft")
    .reduce((s, i) => s + Math.round(Number(i.qty) * i.unit_price_cents), 0);
  const costCents = costs.reduce((s, c) => s + c.amount_cents, 0);
  return { quoteCents, draftCents, costCents, profitCents: quoteCents - costCents };
}

/** Net paid on an invoice: plain SUM of payment rows (refunds negative). */
export async function invoicePaidCents(sess: Sess, invoiceId: number): Promise<number> {
  const client = await db();
  const { data, error } = await client
    .from("payments")
    .select("amount_cents")
    .eq("invoice_id", invoiceId)
    .eq("workspace_id", sess.wsId);
  if (error) throw dbError("Loading payments", error);
  return (data ?? []).reduce((s, p) => s + p.amount_cents, 0);
}

/** INSERT-only into ledger_entries. No update/delete path exists. */
export async function appendLedger(
  sess: Sess,
  entry: {
    jobId: number | null;
    invoiceId: number | null;
    type: LedgerType;
    amountCents: number;
    note: string;
  },
): Promise<void> {
  const { error } = await adminDb()
    .from("ledger_entries")
    .insert({
      workspace_id: sess.wsId,
      job_id: entry.jobId,
      invoice_id: entry.invoiceId,
      type: entry.type,
      amount_cents: entry.amountCents,
      note: entry.note,
    });
  if (error) throw dbError("Writing the money ledger", error);
}

export type JobEventType =
  | "created"
  | "edited"
  | "stage_changed"
  | "item_added"
  | "item_edited"
  | "item_approved"
  | "item_rejected"
  | "item_removed"
  | "cost_added"
  | "cost_removed"
  | "note_added"
  | "photo_added"
  | "estimate_issued"
  | "invoice_issued"
  | "invoice_sent"
  | "invoice_status"
  | "payment_recorded"
  | "refund_recorded"
  | "text_drafted"
  | "text_sent"
  | "archived"
  | "restored"
  | "advisor_alert_answered";

/** INSERT-only into job_events (the job's audit trail). */
export async function logEvent(
  sess: Sess,
  jobId: number,
  type: JobEventType,
  detail: string,
): Promise<void> {
  const { error } = await adminDb()
    .from("job_events")
    .insert({
      workspace_id: sess.wsId,
      job_id: jobId,
      account_id: sess.accountId,
      actor_name: sess.actorName,
      type,
      detail,
    });
  if (error) throw dbError("Writing the job history", error);
}

/** Enforces TRANSITIONS; writes jobs.status + updated_at; logs stage_changed. */
export async function applyStatusTransition(
  sess: Sess,
  jobId: number,
  next: JobStatus,
): Promise<JobStatus> {
  const job = await getJobRow(sess, jobId);
  const allowed = TRANSITIONS[job.status] ?? [];
  if (!allowed.includes(next)) {
    throw new Error(
      `A job that is "${statusLabel(job.status)}" can't move straight to "${statusLabel(next)}". Allowed next steps: ${
        allowed.length
          ? allowed.map(statusLabel).join(", ")
          : "none — this job is finished"
      }.`,
    );
  }
  const client = await db();
  const { error } = await client
    .from("jobs")
    .update({ status: next, updated_at: new Date().toISOString() })
    .eq("id", jobId)
    .eq("workspace_id", sess.wsId);
  if (error) throw dbError("Moving the job", error);
  await logEvent(
    sess,
    jobId,
    "stage_changed",
    `Stage: ${statusLabel(job.status)} → ${statusLabel(next)}`,
  );
  return next;
}

/**
 * Next per-workspace EST/INV number — CHANGE from v2's count-based
 * numbering (EST-${1001 + count}, which could reuse a number after a
 * job delete). Uses the `workspace_counters` table (estimate_seq /
 * invoice_seq, starting at 1000, so first numbers stay EST-1001 /
 * INV-1001) with an optimistic-concurrency increment, so numbers are
 * never reused and never collide between two simultaneous issues.
 */
export async function nextDocumentNumber(
  sess: Sess,
  kind: "estimate" | "invoice",
): Promise<string> {
  const admin = adminDb();
  const col = kind === "estimate" ? "estimate_seq" : "invoice_seq";
  const prefix = kind === "estimate" ? "EST" : "INV";
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data, error } = await admin
      .from("workspace_counters")
      .select("*")
      .eq("workspace_id", sess.wsId)
      .maybeSingle();
    if (error) throw dbError("Reading the document counter", error);
    if (!data) {
      const { error: insErr } = await admin
        .from("workspace_counters")
        .insert({ workspace_id: sess.wsId, estimate_seq: 1000, invoice_seq: 1000 });
      if (insErr && !/duplicate/i.test(insErr.message)) {
        throw dbError("Creating the document counter", insErr);
      }
      continue;
    }
    const current = Number(data[col] ?? 1000);
    const { data: updated, error: updErr } = await admin
      .from("workspace_counters")
      .update({ [col]: current + 1 })
      .eq("workspace_id", sess.wsId)
      .eq(col, current)
      .select(col);
    if (updErr) throw dbError("Advancing the document counter", updErr);
    if (updated && updated.length > 0) {
      return `${prefix}-${current + 1}`;
    }
    // Another request won the race — retry.
  }
  throw new Error("Could not reserve a document number — please try again.");
}

/** Freezes the job's approved line items verbatim into `documents`. */
export async function freezeDocument(
  sess: Sess,
  args: {
    jobId: number;
    invoiceId: number | null;
    kind: "estimate" | "invoice";
    number: string;
  },
): Promise<{ totalCents: number; lineCount: number; documentId: number }> {
  const client = await db();
  const { data: items, error } = await client
    .from("line_items")
    .select("*")
    .eq("job_id", args.jobId)
    .eq("workspace_id", sess.wsId)
    .eq("status", "approved")
    .order("id", { ascending: true });
  if (error) throw dbError("Loading approved line items", error);
  const lines: SnapshotLine[] = ((items ?? []) as LineItemRow[]).map((i) => ({
    description: i.description,
    qty: Number(i.qty),
    unit_price_cents: i.unit_price_cents,
    kind: i.kind,
  }));
  const totalCents = lines.reduce(
    (s, l) => s + Math.round(l.qty * l.unit_price_cents),
    0,
  );
  const { data: inserted, error: insErr } = await adminDb()
    .from("documents")
    .insert({
      workspace_id: sess.wsId,
      job_id: args.jobId,
      invoice_id: args.invoiceId,
      kind: args.kind,
      number: args.number,
      lines_json: lines,
      total_cents: totalCents,
      issued_by_name: sess.actorName,
    })
    .select("id")
    .single();
  if (insErr) throw dbError("Freezing the issued document", insErr);
  return { totalCents, lineCount: lines.length, documentId: (inserted as { id: number }).id };
}

/**
 * Turns a field-note transcript into draft line items via the Advisor
 * adapter. Pricing order: stated price, price book, company history,
 * then a flagged suggested range (Rob Dec 29) — never sent anywhere;
 * the office approves or edits each line first. If extraction fails or
 * finds nothing, the note is still saved and aiNote explains.
 */
export type EstimateTarget =
  | { jobId: number; quickEstimateId?: undefined }
  | { jobId?: undefined; quickEstimateId: number };

export async function applyVoiceNote(
  sess: Sess,
  jobId: number,
  transcript: string,
  memberName: string,
  draftItems = true,
) {
  return applyVoiceNoteToTarget(sess, { jobId }, transcript, memberName, draftItems);
}

export async function applyVoiceNoteToTarget(
  sess: Sess,
  target: EstimateTarget,
  transcript: string,
  memberName: string,
  draftItems = true,
): Promise<{
  voiceNoteId: number;
  draftsCreated: number;
  aiNote: string | null;
  questions: string[];
  visibleInPhoto: string[];
  cannotVerify: string[];
  photosUsed: number;
  checkedSummary: string;
  warnings: string[];
}> {
  const client = await db();
  const parent = target.jobId != null
    ? { job_id: target.jobId, quick_estimate_id: null }
    : { job_id: null, quick_estimate_id: target.quickEstimateId };
  const { data: inserted, error } = await client
    .from("voice_notes")
    .insert({ workspace_id: sess.wsId, ...parent, transcript, member_name: memberName })
    .select("id")
    .single();
  if (error) throw dbError("Saving the field note", error);
  const noteRow = inserted as { id: number };
  if (target.jobId != null) {
    await logEvent(sess, target.jobId, "note_added", "Field note added");
  }
  if (!draftItems) {
    // Job update (Rob/Claude/Zero, Jan 1, 2027): a site update saves
    // the note only. It never drafts money lines on its own.
    return { voiceNoteId: noteRow.id, draftsCreated: 0, aiNote: null, questions: [], visibleInPhoto: [], cannotVerify: [], photosUsed: 0, checkedSummary: "", warnings: [] };
  }
  let draftsCreated = 0;
  let aiNote: string | null = null;
  let questions: string[] = [];
  let visibleInPhoto: string[] = [];
  let cannotVerify: string[] = [];
  let photosUsed = 0;
  let checkedSummary = "";
  let warnings: string[] = [];
  try {
    // Pricing source (Setup → Advisor): "book" prices drafted lines
    // from the company's active price book when the note stated no
    // price; "none" leaves every draft at $0 for the office. A price
    // stated in the note always wins either way.
    let pricingSource: "book" | "none" = "book";
    let advisorOff = false;
    let markupPercent = 20;
    let businessContext: {
      businessTypes?: string;
      serviceArea?: string;
      serviceZip?: string;
    } = {};
    try {
      const { data: prefs } = await adminDb()
        .from("advisor_business_preferences")
        .select(
          "advisor_enabled, pricing_source, business_types, service_area, service_zip, material_markup_percent",
        )
        .eq("workspace_id", sess.wsId)
        .maybeSingle();
      const row = prefs as {
        advisor_enabled?: boolean;
        pricing_source?: string;
        business_types?: string;
        service_area?: string;
        service_zip?: string;
        material_markup_percent?: number;
      } | null;
      if (row?.pricing_source === "none") pricingSource = "none";
      advisorOff = row?.advisor_enabled === false;
      markupPercent = clampMarkupPercent(row?.material_markup_percent ?? 20);
      businessContext = {
        businessTypes: businessTypeLabels(
          (row?.business_types ?? "").split(",").filter(Boolean),
        ).join(", "),
        serviceArea: row?.service_area ?? "",
        serviceZip: row?.service_zip ?? "",
      };
    } catch {
      // Defaults stand: book pricing, Advisor on, 20% markup.
    }
    // Latest 4 job photos ride along as image inputs (signed URLs,
    // minted server-side; the bucket stays private).
    let photoUrls: string[] = [];
    try {
      const photoQuery = adminDb()
        .from("photos")
        .select("blob_key")
        .eq("workspace_id", sess.wsId)
        .order("id", { ascending: false })
        .limit(4);
      const { data: photoRows } = await (target.jobId != null
        ? photoQuery.eq("job_id", target.jobId)
        : photoQuery.eq("quick_estimate_id", target.quickEstimateId));
      for (const p of (photoRows ?? []) as { blob_key: string }[]) {
        try {
          photoUrls.push(await storageAdapter.getUrl(p.blob_key));
        } catch {
          // One unreadable photo never blocks the draft.
        }
      }
    } catch {
      photoUrls = [];
    }
    photosUsed = photoUrls.length;
    const extracted = await advisorAdapter.extractLineItems(transcript, {
      photoUrls,
      businessContext,
      beforeModelCall: async () => {
        if (advisorOff) return false;
        await takeAdvisorUse(adminDb(), sess, { inference: true });
        return true;
      },
    });
    // Load the active price book once (server-side; field never sees
    // these prices — drafts show money only to office).
    let bookEntries: PriceBookEntry[] = [];
    let bookVersion: number | null = null;
    if (pricingSource === "book") {
      try {
        const { data: books } = await adminDb()
          .from("price_books")
          .select("id, version")
          .eq("workspace_id", sess.wsId)
          .eq("is_active", true)
          .limit(1);
        const active = (books ?? [])[0] as { id: number; version: number } | undefined;
        if (active) {
          bookVersion = active.version;
          const { data: items } = await adminDb()
            .from("price_book_items")
            .select("description, unit, unit_price_cents, kind")
            .eq("price_book_id", active.id)
            .eq("workspace_id", sess.wsId);
          bookEntries = ((items ?? []) as {
            description: string;
            unit: string;
            unit_price_cents: number;
            kind: "labor" | "material" | "other";
          }[]).map((i) => ({
            description: i.description,
            unit: i.unit,
            unitPriceCents: i.unit_price_cents,
            kind: i.kind,
          }));
        }
      } catch {
        bookEntries = []; // matching is best-effort; drafts still save at $0
      }
    }
    // Company history: approved lines only, aggregated by description+kind
    // at the median price, matched with the same conservative matcher.
    let historyEntries: PriceBookEntry[] = [];
    if (pricingSource === "book") {
      try {
        const { data: hist } = await adminDb()
          .from("line_items")
          .select("description, unit_price_cents, kind")
          .eq("workspace_id", sess.wsId)
          .eq("status", "approved")
          .gt("unit_price_cents", 0)
          .order("id", { ascending: false })
          .limit(500);
        const groups = new Map<string, { description: string; kind: "labor"|"material"|"other"; prices: number[] }>();
        for (const h of (hist ?? []) as { description: string; unit_price_cents: number; kind: "labor"|"material"|"other" }[]) {
          const key = `${h.kind}|${h.description.toLowerCase().replace(/\s*\(from photo[^)]*\)/i, "").trim()}`;
          const g = groups.get(key) ?? { description: h.description, kind: h.kind, prices: [] };
          g.prices.push(h.unit_price_cents); groups.set(key, g);
        }
        historyEntries = [...groups.values()].map((g) => {
          const sorted = [...g.prices].sort((a,b)=>a-b);
          return { description: g.description, unit: "each", kind: g.kind, unitPriceCents: sorted[Math.floor(sorted.length/2)] };
        });
      } catch { historyEntries = []; }
    }
    // Phase 1 no-guess gate: deterministic completeness questions
    // merge with model questions; critical gaps ask before pricing.
    const gateQuestions = completenessQuestions(transcript, photosUsed > 0);
    questions = [...new Set([...gateQuestions, ...(extracted.questions ?? [])])].slice(0, 5);
    visibleInPhoto = extracted.visibleInPhoto ?? [];
    cannotVerify = extracted.cannotVerify ?? [];
    if (extracted.notice) aiNote = extracted.notice;
    // Dedupe against existing DRAFT lines on this job/estimate: a
    // repeat note must not stack the same item twice. Approved lines
    // are left alone (extra quantity may be legitimate).
    const existingDraftKeys = new Set<string>();
    try {
      const draftQuery = adminDb()
        .from("line_items")
        .select("description, kind")
        .eq("workspace_id", sess.wsId)
        .eq("status", "draft");
      const { data: draftRows } = await (target.jobId != null
        ? draftQuery.eq("job_id", target.jobId)
        : draftQuery.eq("quick_estimate_id", target.quickEstimateId));
      for (const r of (draftRows ?? []) as { description: string; kind: string }[]) {
        existingDraftKeys.add(`${normalizedItemKey(r.description)}|${r.kind}`);
      }
    } catch {
      // Best-effort; within-note dedupe already ran.
    }
    let skippedDuplicates = 0;
    const createdLines: DraftLineLike[] = [];
    for (const item of extracted.items) {
      if (
        existingDraftKeys.has(
          `${normalizedItemKey(item.description)}|${item.kind}`,
        )
      ) {
        skippedDuplicates++;
        continue;
      }
      const matched =
        item.unitPriceCents == null && bookEntries.length > 0
          ? matchPriceBook(item, bookEntries)
          : null;
      const historyMatch =
        item.unitPriceCents == null && !matched && historyEntries.length > 0
          ? matchPriceBook(item, historyEntries)
          : null;
      const suggested =
        item.unitPriceCents == null && !matched && !historyMatch &&
        pricingSource === "book" && item.suggestedLowCents && item.suggestedHighCents
          ? item : null;
      // Internal markup folds into suggested MATERIAL cost ranges
      // only. Stated/book/history prices are customer prices already.
      const markedRange = suggested
        ? applyMarkupToSuggestedRange(
            item.kind,
            suggested.suggestedLowCents!,
            suggested.suggestedHighCents!,
            markupPercent,
          )
        : null;
      const suggestedMid = markedRange
        ? Math.round(((markedRange.lowCents + markedRange.highCents) / 2) / 500) * 500
        : null;
      const { error: itemErr } = await client.from("line_items").insert({
        workspace_id: sess.wsId,
        ...parent,
        description:
          item.origin === "photo" || item.origin === "both"
            ? `${item.description} (from photo — unverified)`
            : item.description,
        qty: item.qty,
        unit_price_cents: item.unitPriceCents ?? matched?.unitPriceCents ?? historyMatch?.unitPriceCents ?? suggestedMid ?? 0,
        kind: item.kind,
        source: matched ? "price_book" : historyMatch ? "history" : suggested ? "suggested" : "voice_draft",
        suggested_low_cents: markedRange ? markedRange.lowCents : null,
        suggested_high_cents: markedRange ? markedRange.highCents : null,
        price_confidence: suggested ? suggested.priceConfidence : null,
        price_basis: suggested ? suggested.priceBasis : historyMatch ? "Priced from your past approved work — office check." : null,
        price_book_version: matched ? bookVersion : null,
        status: "draft",
      });
      if (itemErr) throw itemErr;
      draftsCreated++;
      createdLines.push({
        description: item.description,
        qty: item.qty,
        unitPriceCents: item.unitPriceCents ?? matched?.unitPriceCents ?? historyMatch?.unitPriceCents ?? suggestedMid ?? 0,
        kind: item.kind,
        origin: item.origin,
      });
    }
    if (skippedDuplicates > 0) {
      const dupNote = `${skippedDuplicates} duplicate line${skippedDuplicates === 1 ? "" : "s"} already on this estimate — skipped, office check quantities.`;
      aiNote = aiNote ? `${aiNote} ${dupNote}` : dupNote;
    }
    if (draftsCreated === 0 && !aiNote) {
      aiNote =
        photosUsed > 0
          ? "Saved the note, but no billable items were found in the note or photos."
          : "Saved the note, but no billable items were found in it.";
    }
    // Money warnings/summary are office-only (Zero/Claude pre-ship,
    // Jan 2, 2027): field never sees prices, totals, or book data.
    warnings = sess.role === "office" ? selfCheckDrafts(createdLines, bookEntries) : [];
    checkedSummary = sess.role === "office" ? advisorCheckedSummary({
      priceBookCount: bookEntries.length,
      historyCount: historyEntries.length,
      photosUsed,
      questionCount: questions.length,
      warningCount: warnings.length,
    }) : "Advisor drafted this for office review. Office checks prices before anything is sent.";
    if (target.jobId != null && (warnings.length > 0 || checkedSummary)) {
      try {
        await logEvent(sess, target.jobId, "note_added", `${checkedSummary}${warnings.length ? ` Warnings: ${warnings.join(" | ")}` : ""}`);
      } catch { /* best-effort */ }
    }
    if (questions.length > 0) {
      // Persist questions in job history so the office sees them later,
      // not only in the drafting response.
      try {
        if (target.jobId != null) {
          await logEvent(
            sess,
            target.jobId,
            "note_added",
            `Advisor questions: ${questions.join(" | ")}`,
          );
        }
      } catch {
        // Best-effort; drafts already saved.
      }
    }
  } catch {
    aiNote =
      "Saved the note. The draft line items couldn't be created this time — the note itself is kept.";
  }
  return {
    voiceNoteId: noteRow.id,
    draftsCreated,
    aiNote,
    questions,
    visibleInPhoto,
    cannotVerify,
    photosUsed,
    checkedSummary,
    warnings,
  };
}

export async function applyCost(
  sess: Sess,
  jobId: number,
  description: string,
  amountCents: number,
  kind: "material" | "labor" | "other",
): Promise<number> {
  const client = await db();
  const { data: inserted, error } = await client
    .from("costs")
    .insert({ workspace_id: sess.wsId, job_id: jobId, description, amount_cents: amountCents, kind })
    .select("id")
    .single();
  if (error) throw dbError("Saving the cost", error);
  const row = inserted as { id: number };
  await appendLedger(sess, {
    jobId,
    invoiceId: null,
    type: "cost_recorded",
    amountCents: -amountCents,
    note: description,
  });
  await logEvent(sess, jobId, "cost_added", `Cost logged: ${description}`);
  return row.id;
}

/** Storage key for a photo: <workspace_id>/<job_id>/<uuid>.<ext>. */
export function photoStorageKey(
  workspaceId: number,
  jobId: number,
  mimeType: string,
): string {
  return photoStorageKeyForTarget(workspaceId, { jobId }, mimeType);
}

export function photoStorageKeyForTarget(
  workspaceId: number,
  target: EstimateTarget,
  mimeType: string,
): string {
  const ext = mimeType === "image/png" ? "png" : mimeType === "image/webp" ? "webp" : "jpg";
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  const folder = target.jobId != null ? String(target.jobId) : `quick-${target.quickEstimateId}`;
  return `${workspaceId}/${folder}/${rand}.${ext}`;
}

/**
 * Stores a photo's bytes and files the photo row. The client already
 * resized to max edge 1400px JPEG 0.82 (v2 rule); the server enforces
 * the 10 MB cap and the MIME allowlist.
 */
export async function applyPhoto(
  sess: Sess,
  jobId: number,
  kind: PhotoKind,
  caption: string,
  dataBase64: string,
  mimeType: string,
): Promise<{ photoId: number; url: string }> {
  return applyPhotoToTarget(sess, { jobId }, kind, caption, dataBase64, mimeType);
}

export async function applyPhotoToTarget(
  sess: Sess,
  target: EstimateTarget,
  kind: PhotoKind,
  caption: string,
  dataBase64: string,
  mimeType: string,
): Promise<{ photoId: number; url: string }> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(mimeType)) {
    throw new Error("Photos must be JPEG, PNG or WebP images.");
  }
  const raw = Buffer.from(dataBase64, "base64");
  if (raw.byteLength > 10 * 1024 * 1024) {
    throw new Error("That photo is too big — 10 MB is the limit after resizing.");
  }
  // Strip EXIF/GPS/XMP before storage; verifies the real file type.
  const { bytes, mimeType: cleanMime } = sanitizePhoto(new Uint8Array(raw), mimeType);
  const key = photoStorageKeyForTarget(sess.wsId, target, cleanMime);
  await storageAdapter.put(key, bytes, cleanMime);
  const client = await db();
  const { data: inserted, error } = await client
    .from("photos")
    .insert({
      workspace_id: sess.wsId,
      job_id: target.jobId ?? null,
      quick_estimate_id: target.quickEstimateId ?? null,
      blob_key: key,
      storage_provider: storageAdapter.name,
      kind,
      caption,
      size_bytes: bytes.byteLength,
    })
    .select("id")
    .single();
  if (error) {
    // Don't leave an orphaned object behind when the row write fails.
    await storageAdapter.remove(key).catch(() => undefined);
    throw dbError("Saving the photo", error);
  }
  const row = inserted as { id: number };
  if (target.jobId != null) {
    await logEvent(sess, target.jobId, "photo_added", `${kind} photo added`);
  }
  // Storage accounting (best-effort — never blocks the photo save).
  try {
    const admin = adminDb();
    const { data: ws } = await admin
      .from("workspaces")
      .select("storage_used_bytes")
      .eq("id", sess.wsId)
      .maybeSingle();
    const used = Number((ws as { storage_used_bytes?: number } | null)?.storage_used_bytes ?? 0);
    await admin
      .from("workspaces")
      .update({ storage_used_bytes: used + bytes.byteLength })
      .eq("id", sess.wsId);
  } catch {
    // Accounting is advisory; the photo itself is already saved.
  }
  const url = await storageAdapter.getUrl(key);
  return { photoId: row.id, url };
}

export async function applyCustomerCreate(
  sess: Sess,
  values: { name: string; phone: string; email: string; address: string; notes: string },
): Promise<number> {
  const client = await db();
  const { data: inserted, error } = await client
    .from("customers")
    .insert({ workspace_id: sess.wsId, ...values })
    .select("id")
    .single();
  if (error) throw dbError("Saving the customer", error);
  return (inserted as { id: number }).id;
}

export async function applyJobCreate(
  sess: Sess,
  values: {
    customerId: number;
    title: string;
    description: string;
    address: string;
    scheduledDate: string | null;
  },
): Promise<number> {
  const client = await db();
  const { data: inserted, error } = await client
    .from("jobs")
    .insert({
      workspace_id: sess.wsId,
      customer_id: values.customerId,
      title: values.title,
      description: values.description,
      address: values.address,
      scheduled_date: values.scheduledDate,
    })
    .select("id")
    .single();
  if (error) throw dbError("Saving the job", error);
  const row = inserted as { id: number };
  await logEvent(sess, row.id, "created", `Job created: ${values.title}`);
  return row.id;
}

/** Current Chicago month prefix ("YYYY-MM") — used for month bucketing. */
export function currentMonthPrefix(): string {
  return monthPrefixChicago(new Date());
}

/**
 * Counts this workspace's jobs created in the current Chicago month.
 * Counts rows on the server, so jobs that were created offline and have
 * already synced count exactly like jobs created online.
 */
export async function countJobsThisMonth(
  client: SupabaseClient,
  wsId: number,
): Promise<number> {
  const prefix = currentMonthPrefix();
  const { data, error } = await client
    .from("jobs")
    .select("created_at")
    .eq("workspace_id", wsId);
  if (error) throw dbError("Counting this month's jobs", error);
  return (data ?? []).filter(
    (j) => monthPrefixChicago(new Date(j.created_at as string)) === prefix,
  ).length;
}

/**
 * Free-tier job limit, shared by the online and offline paths so the two
 * can never drift apart. Throws the plain-language message when a free
 * workspace has already used its monthly limit; paid workspaces are
 * unlimited. Call it immediately before creating the job (and re-count
 * every time — jobs applied earlier in the same sync batch already count).
 */
/** Typed so actions can RETURN the message (thrown server-action
 * errors are redacted in production — QA Dec 26, 2026). */
export class FreeJobLimitError extends Error {}

export async function assertFreeJobLimit(
  sess: Sess,
  client: SupabaseClient,
): Promise<void> {
  if (workspaceIsPaid(sess.workspace)) return;
  const limit = workspaceFreeJobLimit(sess.workspace);
  const used = await countJobsThisMonth(client, sess.wsId);
  if (used >= limit) {
    throw new FreeJobLimitError(
      sess.workspace.trial_started_at
        ? `You've used ${used} of ${limit} free jobs this month. Start the subscription in Setup → Subscription & Billing to add more.`
        : `You've used ${used} of ${limit} free jobs this month. In Setup → Subscription & Billing you can start two months free — no card required — or subscribe to add more.`,
    );
  }
}

export function todayStr(): string {
  return todayStrChicago();
}

/** Loads an invoice scoped to the workspace, or throws "Invoice not found." */
export async function getInvoiceRow(sess: Sess, invoiceId: number): Promise<InvoiceRow> {
  const client = await db();
  const { data, error } = await client
    .from("invoices")
    .select("*")
    .eq("id", invoiceId)
    .eq("workspace_id", sess.wsId)
    .maybeSingle();
  if (error) throw dbError("Loading the invoice", error);
  if (!data) throw new Error("Invoice not found.");
  return data as InvoiceRow;
}

/** Loads a customer scoped to the workspace, or null. */
export async function getCustomerRow(
  sess: Sess,
  customerId: number,
): Promise<CustomerRow | null> {
  const client = await db();
  const { data, error } = await client
    .from("customers")
    .select("*")
    .eq("id", customerId)
    .eq("workspace_id", sess.wsId)
    .maybeSingle();
  if (error) throw dbError("Loading the customer", error);
  return (data as CustomerRow | null) ?? null;
}

/** CSV cell escaping (quote when the value contains , " or newline). */
export function csvCell(v: string | number): string {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Loads a frozen document row (for Advisor checks against issued copies). */
export async function getDocumentRow(
  sess: Sess,
  documentId: number,
): Promise<DocumentRow | null> {
  const { data, error } = await adminDb()
    .from("documents")
    .select("*")
    .eq("id", documentId)
    .eq("workspace_id", sess.wsId)
    .maybeSingle();
  if (error) throw dbError("Loading the issued document", error);
  return (data as DocumentRow | null) ?? null;
}

// Estimates, invoices, payments, refunds, CSV export — the standalone
// port of v2's §4.6 group. All six actions are OFFICE ONLY (as in v2).
//
// CHANGES from v2 (ARCHITECTURE.md §12.9 defaults — "tighten"):
// - Numbering is per-workspace SEQUENCES (workspace_counters), not
//   counts — a deleted estimate's number is never reused.
// - `recordPayment` REJECTS overpayment with a plain message (v2
//   accepted it and clamped the displayed balance).
// - `recordRefund` requires the invoice to be sent, overdue, or paid
//   (v2 allowed refunding a draft invoice that had payments).
// - `issueEstimate` runs the Advisor estimate checks against the FROZEN
//   copy (rules plus optional model feedback). A check failure never
//   blocks issuing.

"use server";

import { z } from "zod";
import {
  adminDb,
  appendLedger,
  applyStatusTransition,
  csvCell,
  db,
  dbError,
  freezeDocument,
  getInvoiceRow,
  getJobRow,
  invoicePaidCents,
  jobTotals,
  logEvent,
  nextDocumentNumber,
  todayStr,
} from "@/lib/db/helpers";
import { requireOffice, requireSess } from "@/lib/db/session";
import { dollars } from "@/lib/money";
import { paymentsAdapter } from "@/lib/adapters/payments";
import { runEstimateChecks } from "@/lib/advisor/checks";
import type { CustomerRow, JobRow, LedgerRow, SnapshotLine } from "@/lib/db/types";

const issueEstimateRequest = z.object({ jobId: z.number().int() });

/**
 * Issues an estimate: freezes a verbatim copy of the job's approved
 * line items as an issued document, so later edits can't change what
 * the customer was quoted. Requires an approved quote total > 0.
 * Office only. Does not change job status.
 */
export async function issueEstimate(input: z.infer<typeof issueEstimateRequest>) {
  const args = issueEstimateRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const job = await getJobRow(sess, args.jobId);
  const totals = await jobTotals(sess, args.jobId);
  if (totals.quoteCents <= 0) {
    throw new Error("Add at least one approved line item with a price before issuing an estimate.");
  }
  const number = await nextDocumentNumber(sess, "estimate");
  const frozen = await freezeDocument(sess, {
    jobId: args.jobId,
    invoiceId: null,
    kind: "estimate",
    number,
  });
  await logEvent(
    sess,
    args.jobId,
    "estimate_issued",
    `Estimate ${number} issued for ${job.title}: ${dollars(frozen.totalCents)}`,
  );
  // Advisor: run rules and optional model feedback on the FROZEN copy.
  try {
    const client = await db();
    const { data: doc } = await client
      .from("documents")
      .select("lines_json")
      .eq("id", frozen.documentId)
      .maybeSingle();
    const raw = (doc as { lines_json?: unknown } | null)?.lines_json;
    const lines: SnapshotLine[] = Array.isArray(raw)
      ? (raw as SnapshotLine[])
      : typeof raw === "string"
        ? (JSON.parse(raw) as SnapshotLine[])
        : [];
    await runEstimateChecks(sess, args.jobId, frozen.documentId, lines, frozen.totalCents);
  } catch (e) {
    console.error("Advisor estimate checks failed after issuing:", e);
  }
  return { number, totalCents: frozen.totalCents, lineCount: frozen.lineCount };
}

const createInvoiceRequest = z.object({
  jobId: z.number().int(),
  dueDate: z.string().max(10).nullable(),
});

/**
 * Creates an invoice from a job's approved line items, freezes a
 * verbatim copy of its lines, appends it to the ledger, and moves a
 * finished job to invoiced. Office only.
 *
 * Invoice rule: creating an invoice IS issuing it. It is born
 * "sent" with issued_date = today, so status, issued date, the
 * frozen copy, the ledger `invoice_issued` entry, and the Money
 * totals (unpaid list + still-owed) all agree from the first moment.
 * There is no draft stage and no way back to one; "draft" rows can
 * only be legacy data from before this rule, and they were already
 * frozen/ledgered at creation, so they count as owed until sent/paid.
 * `paid` is derived from payments (recordPayment/recordRefund), never
 * set by hand.
 *
 * Billing never gates invoicing (Chris, Dec 26, 2026): free plan,
 * free trial, active subscription and past-due alike can invoice —
 * the only plan limit in the app is how many NEW jobs a free
 * workspace can create. The one real requirement is a priced,
 * approved item to invoice, and when that is missing the refusal is
 * RETURNED with plain next steps, not thrown (Next redacts thrown
 * server-action errors in production, which left a disabled $0
 * button looking like a subscription lock).
 */
export async function createInvoice(input: z.infer<typeof createInvoiceRequest>) {
  const parsed = createInvoiceRequest.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false as const,
      error: "That invoice couldn't be created — reload the job and try again.",
    };
  }
  const args = parsed.data;
  const sess = await requireSess();
  requireOffice(sess);
  const job = await getJobRow(sess, args.jobId);
  const totals = await jobTotals(sess, args.jobId);
  if (totals.quoteCents <= 0) {
    const client = await db();
    const { data: items } = await client
      .from("line_items")
      .select("status, unit_price_cents")
      .eq("job_id", args.jobId)
      .eq("workspace_id", sess.wsId);
    const rows = (items ?? []) as { status: string; unit_price_cents: number }[];
    const drafts = rows.filter((i) => i.status === "draft").length;
    const approvedUnpriced = rows.filter(
      (i) => i.status === "approved" && i.unit_price_cents <= 0,
    ).length;
    const error =
      drafts > 0
        ? `Nothing to invoice yet: ${drafts} draft item${drafts === 1 ? " is" : "s are"} still waiting in the Estimate section — set the price and tap Approve there, or add a priced value under “Add invoice values” below. Drafts don't count toward an invoice. Your trial or subscription isn't blocking this.`
        : approvedUnpriced > 0
          ? "Nothing to invoice yet: the approved items on this job are priced at $0 — edit a price in the Estimate section, or add a priced value under “Add invoice values” below. Your trial or subscription isn't blocking this."
          : "Nothing to invoice yet: add at least one item with a price under “Add invoice values” below (or in the Estimate section), then tap Create invoice. Your trial or subscription isn't blocking this — invoicing works on every plan.";
    return { ok: false as const, error };
  }
  const number = await nextDocumentNumber(sess, "invoice");
  const client = await db();
  const { data: inserted, error } = await client
    .from("invoices")
    .insert({
      workspace_id: sess.wsId,
      job_id: args.jobId,
      number,
      total_cents: totals.quoteCents,
      status: "sent",
      issued_date: todayStr(),
      due_date: args.dueDate,
    })
    .select("id")
    .single();
  if (error) throw dbError("Creating the invoice", error);
  const row = inserted as { id: number };
  await freezeDocument(sess, {
    jobId: args.jobId,
    invoiceId: row.id,
    kind: "invoice",
    number,
  });
  await appendLedger(sess, {
    jobId: args.jobId,
    invoiceId: row.id,
    type: "invoice_issued",
    amountCents: totals.quoteCents,
    note: `Invoice ${number} for ${job.title}`,
  });
  await logEvent(
    sess,
    args.jobId,
    "invoice_issued",
    `Invoice ${number} created: ${dollars(totals.quoteCents)}`,
  );
  if (job.status === "done") {
    await applyStatusTransition(sess, args.jobId, "invoiced");
  }
  return { ok: true as const, invoiceId: row.id, number, totalCents: totals.quoteCents };
}

const updateInvoiceStatusRequest = z.object({
  invoiceId: z.number().int(),
  status: z.enum(["sent", "overdue"]),
});

/**
 * Marks an invoice sent or overdue (sent also clears a legacy draft
 * or an overdue flag). `paid` is NOT an allowed input — paid is
 * derived by recording payments, and a paid invoice can't be moved
 * by hand either (a refund reopens it). There is no move back to
 * draft: an issued invoice stays issued. Office only.
 */
export async function updateInvoiceStatus(input: z.infer<typeof updateInvoiceStatusRequest>) {
  const args = updateInvoiceStatusRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const inv = await getInvoiceRow(sess, args.invoiceId);
  if (inv.status === "paid") {
    throw new Error(
      `Invoice ${inv.number} is paid — record a refund if money went back, and it will reopen on its own.`,
    );
  }
  const client = await db();
  const { error } = await client
    .from("invoices")
    .update({ status: args.status })
    .eq("id", args.invoiceId)
    .eq("workspace_id", sess.wsId);
  if (error) throw dbError("Updating the invoice", error);
  await logEvent(
    sess,
    inv.job_id,
    args.status === "sent" ? "invoice_sent" : "invoice_status",
    args.status === "sent"
      ? `Invoice ${inv.number} marked sent`
      : `Invoice ${inv.number} moved to ${args.status}`,
  );
  return { ok: true as const };
}

const recordPaymentRequest = z.object({
  invoiceId: z.number().int(),
  amountCents: z.number().int().positive(),
  method: z.string().min(1).max(30),
  paidDate: z.string().min(4).max(10),
});

/**
 * Records a payment against an invoice (manual adapter — providerRef
 * null), appends it to the ledger and the job's history, and marks the
 * invoice (and job) paid when the balance hits zero. Office only.
 * Overpayment is REJECTED (CHANGE from v2, which accepted it).
 */
export async function recordPayment(input: z.infer<typeof recordPaymentRequest>) {
  const args = recordPaymentRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const inv = await getInvoiceRow(sess, args.invoiceId);
  const paidSoFar = await invoicePaidCents(sess, inv.id);
  const balanceBefore = inv.total_cents - paidSoFar;
  if (args.amountCents > balanceBefore) {
    throw new Error(
      `That payment is ${dollars(args.amountCents - balanceBefore)} more than the ${dollars(balanceBefore)} still owed on ${inv.number}.`,
    );
  }
  const rec = await paymentsAdapter.record({
    amountCents: args.amountCents,
    method: args.method,
  });
  const client = await db();
  const { error } = await client.from("payments").insert({
    workspace_id: sess.wsId,
    invoice_id: inv.id,
    amount_cents: args.amountCents,
    kind: "payment",
    method: args.method,
    provider: paymentsAdapter.name,
    provider_ref: rec.providerRef,
    paid_date: args.paidDate,
  });
  if (error) throw dbError("Recording the payment", error);
  await appendLedger(sess, {
    jobId: inv.job_id,
    invoiceId: inv.id,
    type: "payment_received",
    amountCents: args.amountCents,
    note: `Payment on ${inv.number} (${args.method})`,
  });
  await logEvent(
    sess,
    inv.job_id,
    "payment_recorded",
    `Payment of ${dollars(args.amountCents)} on ${inv.number} (${args.method})`,
  );
  const paidCents = await invoicePaidCents(sess, inv.id);
  const balanceCents = Math.max(0, inv.total_cents - paidCents);
  let status = inv.status;
  if (balanceCents === 0 && inv.status !== "paid") {
    status = "paid";
    const { error: updErr } = await client
      .from("invoices")
      .update({ status: "paid" })
      .eq("id", inv.id)
      .eq("workspace_id", sess.wsId);
    if (updErr) throw dbError("Marking the invoice paid", updErr);
    const job = await getJobRow(sess, inv.job_id);
    if (job.status === "invoiced") {
      await applyStatusTransition(sess, inv.job_id, "paid");
    }
  }
  return { invoiceStatus: status, paidCents, balanceCents };
}

const recordRefundRequest = z.object({
  invoiceId: z.number().int(),
  amountCents: z.number().int().positive(),
  method: z.string().min(1).max(30),
  note: z.string().max(300),
});

/**
 * Refunds money on an invoice: a negative refund payment row plus a
 * refund ledger entry (nothing is edited or deleted), and the invoice
 * — and the job — reopen if a balance comes back. Office only.
 * Requires something paid, amount ≤ paid, and the invoice to be sent,
 * overdue, or paid (CHANGE from v2, which allowed draft invoices).
 * New invoices are born sent, so the draft rejection only guards
 * legacy draft rows — marking one sent clears it.
 */
export async function recordRefund(input: z.infer<typeof recordRefundRequest>) {
  const args = recordRefundRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const inv = await getInvoiceRow(sess, args.invoiceId);
  if (inv.status === "draft") {
    throw new Error(`Invoice ${inv.number} is still a draft — mark it sent before refunding anything on it.`);
  }
  const paidSoFar = await invoicePaidCents(sess, inv.id);
  if (paidSoFar <= 0) {
    throw new Error("Nothing has been paid on this invoice yet, so there's nothing to refund.");
  }
  if (args.amountCents > paidSoFar) {
    throw new Error(
      `You can't refund ${dollars(args.amountCents)} — only ${dollars(paidSoFar)} has been paid on ${inv.number}.`,
    );
  }
  const client = await db();
  const { error } = await client.from("payments").insert({
    workspace_id: sess.wsId,
    invoice_id: inv.id,
    amount_cents: -args.amountCents,
    kind: "refund",
    method: args.method,
    provider: paymentsAdapter.name,
    provider_ref: null,
    paid_date: todayStr(),
  });
  if (error) throw dbError("Recording the refund", error);
  const reason = args.note.trim();
  await appendLedger(sess, {
    jobId: inv.job_id,
    invoiceId: inv.id,
    type: "refund",
    amountCents: -args.amountCents,
    note: `Refund on ${inv.number} (${args.method})${reason ? ` — ${reason}` : ""}`,
  });
  await logEvent(
    sess,
    inv.job_id,
    "refund_recorded",
    `Refund of ${dollars(args.amountCents)} on ${inv.number}${reason ? ` — ${reason}` : ""}`,
  );
  const paidCents = await invoicePaidCents(sess, inv.id);
  const balanceCents = Math.max(0, inv.total_cents - paidCents);
  let status = inv.status;
  if (balanceCents > 0 && inv.status === "paid") {
    status = "sent";
    const { error: updErr } = await client
      .from("invoices")
      .update({ status: "sent" })
      .eq("id", inv.id)
      .eq("workspace_id", sess.wsId);
    if (updErr) throw dbError("Reopening the invoice", updErr);
    const job = await getJobRow(sess, inv.job_id);
    if (job.status === "paid") {
      await applyStatusTransition(sess, inv.job_id, "invoiced");
    }
  }
  return { invoiceStatus: status, paidCents, balanceCents };
}

/**
 * Exports the business's own data as three CSVs: customers, jobs with
 * quote/cost/profit, and the full money ledger. Office only. No
 * line-item, photo, voice-note, or Advisor data in the export (as v2).
 */
export async function exportData() {
  const sess = await requireSess();
  requireOffice(sess);
  const client = await db();
  const { data: custs, error: cErr } = await client
    .from("customers")
    .select("*")
    .eq("workspace_id", sess.wsId)
    .order("name", { ascending: true });
  if (cErr) throw dbError("Loading customers", cErr);
  const { data: allJobs, error: jErr } = await client
    .from("jobs")
    .select("*")
    .eq("workspace_id", sess.wsId)
    .order("id", { ascending: true });
  if (jErr) throw dbError("Loading jobs", jErr);
  const custRows = (custs ?? []) as CustomerRow[];
  const jobRows = (allJobs ?? []) as JobRow[];
  const custById = new Map(custRows.map((c) => [c.id, c]));
  const jobById = new Map(jobRows.map((j) => [j.id, j]));

  const customersCsv = [
    "Name,Phone,Email,Address,Notes,Jobs,Added",
    ...custRows.map((c) =>
      [
        c.name,
        c.phone,
        c.email,
        c.address,
        c.notes,
        jobRows.filter((j) => j.customer_id === c.id).length,
        (typeof c.created_at === "string" ? c.created_at : new Date(c.created_at).toISOString()).slice(0, 10),
      ]
        .map(csvCell)
        .join(","),
    ),
  ].join("\n");

  const jobCsvRows: string[] = [];
  for (const j of jobRows) {
    const totals = await jobTotals(sess, j.id);
    jobCsvRows.push(
      [
        j.id,
        j.title,
        custById.get(j.customer_id)?.name ?? "",
        j.status,
        j.address,
        j.scheduled_date ?? "",
        (totals.quoteCents / 100).toFixed(2),
        (totals.costCents / 100).toFixed(2),
        (totals.profitCents / 100).toFixed(2),
        j.archived_at ? "archived" : "",
        (typeof j.created_at === "string" ? j.created_at : new Date(j.created_at).toISOString()).slice(0, 10),
      ]
        .map(csvCell)
        .join(","),
    );
  }
  const jobsCsv = [
    "Job ID,Title,Customer,Status,Address,Scheduled date,Quote $,Costs $,Profit $,Archived,Created",
    ...jobCsvRows,
  ].join("\n");

  const { data: ledger, error: lErr } = await adminDb()
    .from("ledger_entries")
    .select("*")
    .eq("workspace_id", sess.wsId)
    .order("id", { ascending: true });
  if (lErr) throw dbError("Loading the money ledger", lErr);
  const { data: invs, error: invErr } = await client
    .from("invoices")
    .select("*")
    .eq("workspace_id", sess.wsId);
  if (invErr) throw dbError("Loading invoices", invErr);
  const invById = new Map(
    ((invs ?? []) as { id: number; number: string }[]).map((i) => [i.id, i]),
  );
  const moneyCsv = [
    "Date,Type,Job,Invoice,Amount $,Note",
    ...((ledger ?? []) as LedgerRow[]).map((l) =>
      [
        (typeof l.created_at === "string" ? l.created_at : new Date(l.created_at).toISOString()).slice(0, 10),
        l.type.replace("_", " "),
        l.job_id != null ? (jobById.get(l.job_id)?.title ?? "") : "",
        l.invoice_id != null ? (invById.get(l.invoice_id)?.number ?? "") : "",
        (l.amount_cents / 100).toFixed(2),
        l.note,
      ]
        .map(csvCell)
        .join(","),
    ),
  ].join("\n");

  return { customersCsv, jobsCsv, moneyCsv };
}

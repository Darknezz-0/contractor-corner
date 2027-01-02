// Job actions — the standalone port of v2's §4.4 group.
//
// CHANGES from v2:
// - `saveJob` ENFORCES the free-tier limit server-side (v2 counted it
//   and displayed it but never enforced it). Creating a job beyond the
//   workspace's limit (default 4/month, a workspace setting) is rejected
//   with a plain-language message pointing at Billing — unless the
//   workspace has an active subscription (unlimited). BTYH's test
//   workspace can be set to paid/unlimited. Editing an existing job is
//   never limited.
// - `deleteJob` also removes the job's photo objects from Storage
//   (v2 orphaned the blobs) and decrements the storage counter.

"use server";

import { z } from "zod";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  adminDb,
  applyJobCreate,
  applyStatusTransition,
  assertFreeJobLimit,
  FreeJobLimitError,
  db,
  dbError,
  getCustomerRow,
  getJobRow,
  jobTotals,
  logEvent,
  TRANSITIONS,
  JOB_STATUSES,
} from "@/lib/db/helpers";
import {
  requireOffice,
  requireSess,
  workspaceFeatures,
} from "@/lib/db/session";
import { storageAdapter } from "@/lib/adapters/storage";
import { redactMoneyText } from "@/lib/money";
import type {
  ClientUpdateRow,
  CostRow,
  CustomerRow,
  DocumentRow,
  InvoiceRow,
  JobRow,
  JobStatus,
  LineItemRow,
  PaymentRow,
  PhotoRow,
  SnapshotLine,
  VoiceNoteRow,
} from "@/lib/db/types";

/** Lists jobs, newest first, each with customer, totals, draft count.
 * Perf (Dec 27, 2026 — Rob: "takes a minute page-to-page"): was
 * 3 sequential queries PER JOB (items, costs, items again). Now
 * 4 parallel queries total, totals computed in memory. */
export async function listJobs() {
  const sess = await requireSess();
  const client = await db();
  const [jobsRes, custRes, itemsRes, costsRes] = await Promise.all([
    client.from("jobs").select("*").eq("workspace_id", sess.wsId).order("id", { ascending: false }),
    client.from("customers").select("*").eq("workspace_id", sess.wsId),
    client.from("line_items").select("job_id,status,qty,unit_price_cents").eq("workspace_id", sess.wsId),
    client.from("costs").select("job_id,amount_cents").eq("workspace_id", sess.wsId),
  ]);
  if (jobsRes.error) throw dbError("Listing jobs", jobsRes.error);
  if (custRes.error) throw dbError("Loading customers", custRes.error);
  if (itemsRes.error) throw dbError("Loading line items", itemsRes.error);
  if (costsRes.error) throw dbError("Loading costs", costsRes.error);
  const custById = new Map(((custRes.data ?? []) as CustomerRow[]).map((c) => [c.id, c]));
  const quoteByJob = new Map<number, number>();
  const draftByJob = new Map<number, number>();
  for (const i of (itemsRes.data ?? []) as { job_id: number | null; status: string; qty: number; unit_price_cents: number }[]) {
    if (i.job_id == null) continue; // quick-estimate line, not on a job yet
    if (i.status === "approved") quoteByJob.set(i.job_id, (quoteByJob.get(i.job_id) ?? 0) + Math.round(Number(i.qty) * i.unit_price_cents));
    if (i.status === "draft") draftByJob.set(i.job_id, (draftByJob.get(i.job_id) ?? 0) + 1);
  }
  const costByJob = new Map<number, number>();
  for (const c of (costsRes.data ?? []) as { job_id: number; amount_cents: number }[]) {
    costByJob.set(c.job_id, (costByJob.get(c.job_id) ?? 0) + c.amount_cents);
  }
  const office = sess.role === "office";
  return {
    jobs: ((jobsRes.data ?? []) as JobRow[]).map((j) => {
      const quoteCents = quoteByJob.get(j.id) ?? 0;
      const costCents = costByJob.get(j.id) ?? 0;
      return {
        id: j.id,
        customerId: j.customer_id,
        customerName: custById.get(j.customer_id)?.name ?? "Unknown",
        customerPhone: custById.get(j.customer_id)?.phone ?? "",
        title: j.title,
        description: j.description,
        address: j.address,
        status: j.status,
        scheduledDate: j.scheduled_date,
        archived: j.archived_at != null,
        // Field sees the work, never the money.
        quoteCents: office ? quoteCents : 0,
        costCents: office ? costCents : 0,
        profitCents: office ? quoteCents - costCents : 0,
        draftCount: draftByJob.get(j.id) ?? 0,
        createdAt: typeof j.created_at === "string" ? j.created_at : new Date(j.created_at).toISOString(),
      };
    }),
  };
}

const getJobRequest = z.object({ jobId: z.number().int() });

/**
 * One job with everything on it: line items, costs, photos (with
 * 1-hour signed URLs minted server-side), voice notes, invoices with
 * payments/refunds, frozen issued documents, the latest 200 events,
 * client text drafts, totals, and the allowed status moves.
 */
export async function getJob(input: z.infer<typeof getJobRequest>) {
  const args = getJobRequest.parse(input);
  const sess = await requireSess();
  const client = await db();
  const job = await getJobRow(sess, args.jobId);
  // Perf (Dec 27, 2026): was ~11 sequential queries + one signed-URL
  // round trip per photo + one payments query per invoice. All
  // independent reads now run in one parallel round; payments come
  // back in one query grouped in memory; totals computed from the
  // items/costs already fetched (no jobTotals re-query).
  const [cust, itemsRes, costsRes, photosRes, notesRes, invRes, paysRes, docRes, eventRes, updRes] =
    await Promise.all([
      getCustomerRow(sess, job.customer_id),
      client.from("line_items").select("*").eq("job_id", job.id).eq("workspace_id", sess.wsId).order("id", { ascending: true }),
      client.from("costs").select("*").eq("job_id", job.id).eq("workspace_id", sess.wsId).order("id", { ascending: true }),
      client.from("photos").select("*").eq("job_id", job.id).eq("workspace_id", sess.wsId).order("id", { ascending: false }),
      client.from("voice_notes").select("*").eq("job_id", job.id).eq("workspace_id", sess.wsId).order("id", { ascending: false }),
      client.from("invoices").select("*").eq("job_id", job.id).eq("workspace_id", sess.wsId).order("id", { ascending: false }),
      client.from("payments").select("id,invoice_id,amount_cents,kind,method,paid_date").eq("workspace_id", sess.wsId).order("id", { ascending: true }),
      adminDb().from("documents").select("*").eq("job_id", job.id).eq("workspace_id", sess.wsId).order("id", { ascending: false }),
      adminDb().from("job_events").select("*").eq("job_id", job.id).eq("workspace_id", sess.wsId).order("id", { ascending: false }).limit(200),
      client.from("client_updates").select("*").eq("job_id", job.id).eq("workspace_id", sess.wsId).order("id", { ascending: false }),
    ]);
  const { data: items, error: iErr } = itemsRes;
  if (iErr) throw dbError("Loading line items", iErr);
  const { data: jobCosts, error: cErr } = costsRes;
  if (cErr) throw dbError("Loading costs", cErr);
  const { data: photoRows, error: pErr } = photosRes;
  if (pErr) throw dbError("Loading photos", pErr);
  const photos = await Promise.all(
    ((photoRows ?? []) as PhotoRow[]).map(async (ph) => ({
      id: ph.id,
      url: await storageAdapter.getUrl(ph.blob_key),
      kind: ph.kind,
      caption: ph.caption,
    })),
  );
  const { data: notes, error: nErr } = notesRes;
  if (nErr) throw dbError("Loading field notes", nErr);
  const { data: invRows, error: invErr } = invRes;
  if (invErr) throw dbError("Loading invoices", invErr);
  const { data: allPays, error: payErr } = paysRes;
  if (payErr) throw dbError("Loading payments", payErr);
  const paysByInvoice = new Map<number, PaymentRow[]>();
  for (const pay of (allPays ?? []) as PaymentRow[]) {
    const arr = paysByInvoice.get(pay.invoice_id) ?? [];
    arr.push(pay);
    paysByInvoice.set(pay.invoice_id, arr);
  }
  const invoices = ((invRows ?? []) as InvoiceRow[]).map((inv) => {
    const payRows = paysByInvoice.get(inv.id) ?? [];
    return {
      id: inv.id,
      jobId: inv.job_id,
      number: inv.number,
      totalCents: inv.total_cents,
      paidCents: payRows.reduce((sum, pay) => sum + pay.amount_cents, 0),
      status: inv.status,
      issuedDate: inv.issued_date,
      dueDate: inv.due_date,
      payments: payRows.map((pay) => ({
        id: pay.id,
        amountCents: pay.amount_cents,
        kind: pay.kind,
        method: pay.method,
        paidDate: pay.paid_date,
      })),
    };
  });
  const { data: docRows, error: dErr } = docRes;
  if (dErr) throw dbError("Loading issued documents", dErr);
  const documents = ((docRows ?? []) as DocumentRow[]).map((doc) => {
    let lines: SnapshotLine[] = [];
    try {
      const parsed: unknown =
        typeof doc.lines_json === "string"
          ? JSON.parse(doc.lines_json)
          : doc.lines_json;
      if (Array.isArray(parsed)) lines = parsed as SnapshotLine[];
    } catch {
      lines = [];
    }
    return {
      id: doc.id,
      kind: doc.kind,
      number: doc.number,
      invoiceId: doc.invoice_id,
      lines,
      totalCents: doc.total_cents,
      issuedByName: doc.issued_by_name,
      createdAt:
        typeof doc.created_at === "string"
          ? doc.created_at
          : new Date(doc.created_at).toISOString(),
    };
  });
  const { data: eventRows, error: eErr } = eventRes;
  if (eErr) throw dbError("Loading job history", eErr);
  const { data: updRows, error: uErr } = updRes;
  if (uErr) throw dbError("Loading client texts", uErr);
  const itemRows = (items ?? []) as LineItemRow[];
  const quoteCents = itemRows.filter((i) => i.status === "approved").reduce((sum, i) => sum + Math.round(Number(i.qty) * i.unit_price_cents), 0);
  const draftCents = itemRows.filter((i) => i.status === "draft").reduce((sum, i) => sum + Math.round(Number(i.qty) * i.unit_price_cents), 0);
  const costCents = ((jobCosts ?? []) as CostRow[]).reduce((sum, c) => sum + c.amount_cents, 0);
  const totals = { quoteCents, draftCents, costCents, profitCents: quoteCents - costCents };
  // Field sees the work, never the money: prices/costs zeroed,
  // invoices, frozen documents and customer texts (all money-bearing,
  // all office-only sections in the UI) withheld, history details
  // scrubbed of dollar amounts. Office payload is unchanged.
  const office = sess.role === "office";
  return {
    job: {
      id: job.id,
      customerId: job.customer_id,
      customerName: cust?.name ?? "Unknown",
      customerPhone: cust?.phone ?? "",
      customerEmail: office ? (cust?.email ?? "") : "",
      title: job.title,
      description: job.description,
      address: job.address,
      status: job.status,
      scheduledDate: job.scheduled_date,
      archived: job.archived_at != null,
      hasMoney: (invRows ?? []).length > 0,
      allowedNext: TRANSITIONS[job.status],
    },
    lineItems: ((items ?? []) as LineItemRow[]).map((i) => ({
      id: i.id,
      description: i.description,
      qty: Number(i.qty),
      unitPriceCents: office ? i.unit_price_cents : 0,
      kind: i.kind,
      source: i.source,
      status: i.status,
      priceBookVersion: i.price_book_version,
      suggestedLowCents: office ? (i.suggested_low_cents ?? null) : null,
      suggestedHighCents: office ? (i.suggested_high_cents ?? null) : null,
      priceConfidence: office ? (i.price_confidence ?? null) : null,
      priceBasis: office ? (i.price_basis ?? null) : null,
    })),
    costs: ((jobCosts ?? []) as CostRow[]).map((c) => ({
      id: c.id,
      description: c.description,
      amountCents: office ? c.amount_cents : 0,
      kind: c.kind,
    })),
    photos,
    voiceNotes: ((notes ?? []) as VoiceNoteRow[]).map((n) => ({
      id: n.id,
      transcript: n.transcript,
      memberName: n.member_name,
      createdAt:
        typeof n.created_at === "string"
          ? n.created_at
          : new Date(n.created_at).toISOString(),
    })),
    invoices: office ? invoices : [],
    documents: office ? documents : [],
    events: ((eventRows ?? []) as { id: number; type: string; detail: string; actor_name: string; created_at: string }[]).map(
      (e) => ({
        id: e.id,
        type: e.type,
        detail: office ? e.detail : redactMoneyText(e.detail),
        actorName: e.actor_name,
        createdAt:
          typeof e.created_at === "string"
            ? e.created_at
            : new Date(e.created_at).toISOString(),
      }),
    ),
    updates: (office ? ((updRows ?? []) as ClientUpdateRow[]) : []).map((u) => ({
      id: u.id,
      kind: u.kind,
      message: u.message,
      status: u.status,
      createdAt:
        typeof u.created_at === "string"
          ? u.created_at
          : new Date(u.created_at).toISOString(),
    })),
    totals: office
      ? totals
      : { quoteCents: 0, draftCents: 0, costCents: 0, profitCents: 0 },
    features: workspaceFeatures(sess.workspace),
  };
}

const saveJobRequest = z.object({
  id: z.number().int().nullable(),
  customerId: z.number().int(),
  title: z.string().min(1).max(160),
  description: z.string().max(2000),
  address: z.string().max(300),
  scheduledDate: z.string().max(10).nullable(),
});

/**
 * Creates a job under a customer, or updates a job's details (not its
 * status). Both are written to the job's history. The customer must
 * exist in the workspace. Any role.
 *
 * Free-tier limit (CHANGE — enforced server-side): creating a job when
 * the workspace already used its monthly limit is rejected, unless the
 * workspace has an active subscription. Editing is never limited.
 */
export async function saveJob(input: z.infer<typeof saveJobRequest>) {
  const args = saveJobRequest.parse(input);
  const sess = await requireSess();
  const client = await db();
  const cust = await getCustomerRow(sess, args.customerId);
  if (!cust) throw new Error("Pick a customer first.");
  const values = {
    customerId: args.customerId,
    title: args.title.trim(),
    description: args.description.trim(),
    address: args.address.trim(),
    scheduledDate: args.scheduledDate,
  };
  if (args.id != null) {
    await getJobRow(sess, args.id);
    const { error } = await client
      .from("jobs")
      .update({
        customer_id: values.customerId,
        title: values.title,
        description: values.description,
        address: values.address,
        scheduled_date: values.scheduledDate,
        updated_at: new Date().toISOString(),
      })
      .eq("id", args.id)
      .eq("workspace_id", sess.wsId);
    if (error) throw dbError("Saving the job", error);
    await logEvent(sess, args.id, "edited", "Job details updated");
    return { ok: true as const, id: args.id, error: null };
  }
  // Free-tier limit (shared with the offline sync path — see
  // assertFreeJobLimit): creating a job when the workspace already used
  // its monthly limit is rejected, unless the workspace has an active
  // subscription. Editing is never limited. The refusal is RETURNED,
  // not thrown — Next redacts thrown server-action errors in
  // production, so the billing pointer never reached the phone
  // (QA Dec 26, 2026; same pattern as deleteCustomer).
  try {
    await assertFreeJobLimit(sess, client);
  } catch (e) {
    if (e instanceof FreeJobLimitError) {
      return { ok: false as const, id: null, error: e.message };
    }
    throw e;
  }
  const id = await applyJobCreate(sess, values);
  return { ok: true as const, id, error: null };
}

const changeJobStatusRequest = z.object({
  jobId: z.number().int(),
  status: z.enum(JOB_STATUSES),
});

/** Moves a job along the state machine. Any role. */
export async function changeJobStatus(input: z.infer<typeof changeJobStatusRequest>) {
  const args = changeJobStatusRequest.parse(input);
  const sess = await requireSess();
  const next = await applyStatusTransition(sess, args.jobId, args.status as JobStatus);
  return { status: next };
}

const jobIdRequest = z.object({ jobId: z.number().int() });

/** Archives a job: off the working lists, nothing deleted. Office only. */
export async function archiveJob(input: z.infer<typeof jobIdRequest>) {
  const args = jobIdRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  await getJobRow(sess, args.jobId);
  const client = await db();
  const { error } = await client
    .from("jobs")
    .update({ archived_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", args.jobId)
    .eq("workspace_id", sess.wsId);
  if (error) throw dbError("Archiving the job", error);
  await logEvent(sess, args.jobId, "archived", "Job archived");
  return { ok: true as const };
}

/** Brings an archived job back onto the working lists. Office only. */
export async function restoreJob(input: z.infer<typeof jobIdRequest>) {
  const args = jobIdRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  await getJobRow(sess, args.jobId);
  const client = await db();
  const { error } = await client
    .from("jobs")
    .update({ archived_at: null, updated_at: new Date().toISOString() })
    .eq("id", args.jobId)
    .eq("workspace_id", sess.wsId);
  if (error) throw dbError("Restoring the job", error);
  await logEvent(sess, args.jobId, "restored", "Job brought back from the archive");
  return { ok: true as const };
}

/**
 * Hard-deletes a job ONLY when it has no invoices — a job with money
 * on it must be cancelled or archived instead. Office only. Deletes
 * all child rows including job_events and frozen documents, and
 * removes the job's photo objects from Storage (CHANGE from v2, which
 * orphaned the blobs). Cost ledger rows for a deleted job stay in the
 * ledger by design (append-only money trail; they point at a deleted
 * job id, as in v2).
 */
export async function deleteJob(input: z.infer<typeof jobIdRequest>) {
  const args = jobIdRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const client = await createServerSupabaseClient();
  await getJobRow(sess, args.jobId);
  const { data: invs, error: invErr } = await client
    .from("invoices")
    .select("id")
    .eq("job_id", args.jobId)
    .eq("workspace_id", sess.wsId)
    .limit(1);
  if (invErr) throw dbError("Checking the job's invoices", invErr);
  if (invs && invs.length > 0) {
    throw new Error(
      "This job has invoices or payments on it, so it can't be deleted — that would erase the money trail. Cancel it or archive it instead; both keep the records.",
    );
  }
  const { data: photoRows } = await client
    .from("photos")
    .select("blob_key")
    .eq("job_id", args.jobId)
    .eq("workspace_id", sess.wsId);
  const tables = [
    "line_items",
    "costs",
    "photos",
    "voice_notes",
    "client_updates",
  ] as const;
  for (const table of tables) {
    const { error } = await client
      .from(table)
      .delete()
      .eq("job_id", args.jobId)
      .eq("workspace_id", sess.wsId);
    if (error) throw dbError(`Deleting the job's ${table}`, error);
  }
  // `documents` and `job_events` forbid deletes under RLS (append-only /
  // frozen), so the service-role client removes them — the office gate
  // and the zero-invoices guard above already ran in this action.
  for (const table of ["documents", "job_events"] as const) {
    const { error } = await adminDb()
      .from(table)
      .delete()
      .eq("job_id", args.jobId)
      .eq("workspace_id", sess.wsId);
    if (error) throw dbError(`Deleting the job's ${table}`, error);
  }
  const { error: jobErr } = await client
    .from("jobs")
    .delete()
    .eq("id", args.jobId)
    .eq("workspace_id", sess.wsId);
  if (jobErr) throw dbError("Deleting the job", jobErr);
  // Remove the stored photo objects (best-effort; the rows are gone).
  for (const p of (photoRows ?? []) as { blob_key: string }[]) {
    await storageAdapter.remove(p.blob_key).catch(() => undefined);
  }
  return { ok: true as const };
}

/**
 * Duplicates a job as a fresh lead: same customer, title + " (copy)",
 * description, address, and estimate line items. Invoices, payments,
 * costs, photos and history do NOT copy — the copy starts clean.
 * Office only; counts toward the free-tier job limit like any new job.
 */
export async function duplicateJob(input: z.infer<typeof jobIdRequest>) {
  const args = jobIdRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const client = await db();
  const job = await getJobRow(sess, args.jobId);
  try {
    await assertFreeJobLimit(sess, client);
  } catch (e) {
    if (e instanceof FreeJobLimitError) {
      return { ok: false as const, id: null, error: e.message };
    }
    throw e;
  }
  const newId = await applyJobCreate(sess, {
    customerId: job.customer_id,
    title: `${job.title} (copy)`.slice(0, 160),
    description: job.description,
    address: job.address,
    scheduledDate: null,
  });
  const { data: items, error: iErr } = await client
    .from("line_items")
    .select("*")
    .eq("job_id", job.id)
    .eq("workspace_id", sess.wsId)
    .order("id", { ascending: true });
  if (iErr) throw dbError("Copying the estimate items", iErr);
  const rows = ((items ?? []) as LineItemRow[]).map((i) => ({
    workspace_id: sess.wsId,
    job_id: newId,
    description: i.description,
    qty: i.qty,
    unit_price_cents: i.unit_price_cents,
    kind: i.kind,
    source: i.source,
    status: i.status,
    price_book_version: i.price_book_version,
  }));
  if (rows.length > 0) {
    const { error } = await client.from("line_items").insert(rows);
    if (error) throw dbError("Copying the estimate items", error);
  }
  await logEvent(sess, newId, "created", `Duplicated from job #${job.id} (${job.title})`);
  return { ok: true as const, id: newId, error: null };
}

// Quick Estimate actions (Rob, Dec 28, 2026): estimate-first, before
// any customer or job exists. BOTH office and field can start one —
// office goes out on estimates too. Creator + office see the draft;
// other field members never. Advisor/manual lines keep draft prices
// for the creator; office approves before anything is sent/approved.
// A draft does not count against the free job limit; converting it
// to a customer + job does (transactional RPC, migration 0018).

"use server";

import { z } from "zod";
import {
  adminDb,
  applyPhotoToTarget,
  applyVoiceNoteToTarget,
  db,
  dbError,
} from "@/lib/db/helpers";
import { requireOffice, requireSess, type Sess } from "@/lib/db/session";
import { storageAdapter } from "@/lib/adapters/storage";
import { workspaceStorageCapBytes } from "@/lib/env";
import {
  canApproveQuickLines,
  canSeeQuickEstimate,
  quickEstimateCapReached,
  QUICK_ESTIMATE_CAP_MESSAGE,
} from "@/lib/quick-estimate-core";
import type {
  LineItemRow,
  PhotoRow,
  QuickEstimateRow,
  VoiceNoteRow,
} from "@/lib/db/types";

async function getQuickRow(sess: Sess, id: number): Promise<QuickEstimateRow> {
  const client = await db();
  const { data, error } = await client
    .from("quick_estimates")
    .select("*")
    .eq("id", id)
    .eq("workspace_id", sess.wsId)
    .maybeSingle();
  if (error) throw dbError("Loading the quick estimate", error);
  const row = (data as QuickEstimateRow | null) ?? null;
  // RLS already hides other field members' drafts; re-check in code so
  // the rule never depends on one layer.
  if (!row || !canSeeQuickEstimate(sess.role, sess.accountId, row)) {
    throw new Error("Quick estimate not found.");
  }
  return row;
}

function requireDraft(row: QuickEstimateRow): void {
  if (row.status !== "draft") {
    throw new Error(
      row.status === "converted"
        ? "This quick estimate already became a job."
        : "This quick estimate was discarded.",
    );
  }
}

const detailsRequest = z.object({
  customerName: z.string().max(120),
  customerPhone: z.string().max(40),
  address: z.string().max(300),
  title: z.string().max(160),
  description: z.string().max(2000),
});

/** Starts a quick estimate. Any role. Everything optional. */
export async function createQuickEstimate(
  input: z.infer<typeof detailsRequest>,
) {
  const args = detailsRequest.parse(input);
  const sess = await requireSess();
  const client = await db();
  const { data: open, error: countErr } = await client
    .from("quick_estimates")
    .select("id")
    .eq("workspace_id", sess.wsId)
    .eq("status", "draft");
  if (countErr) throw dbError("Counting open quick estimates", countErr);
  // Cap is workspace-wide; field RLS hides others' drafts from the
  // count above, so count with the service client after session check.
  const { data: allOpen, error: allErr } = await adminDb()
    .from("quick_estimates")
    .select("id")
    .eq("workspace_id", sess.wsId)
    .eq("status", "draft");
  if (allErr) throw dbError("Counting open quick estimates", allErr);
  if (quickEstimateCapReached((allOpen ?? open ?? []).length)) {
    return { ok: false as const, id: null, error: QUICK_ESTIMATE_CAP_MESSAGE };
  }
  const { data, error } = await client
    .from("quick_estimates")
    .insert({
      workspace_id: sess.wsId,
      creator_account_id: sess.accountId,
      creator_name: sess.actorName,
      status: "draft",
      customer_name: args.customerName.trim(),
      customer_phone: args.customerPhone.trim(),
      address: args.address.trim(),
      title: args.title.trim(),
      description: args.description.trim(),
    })
    .select("id")
    .single();
  if (error) {
    if (/Quick estimate limit reached/i.test(error.message)) {
      return { ok: false as const, id: null, error: QUICK_ESTIMATE_CAP_MESSAGE };
    }
    throw dbError("Starting the quick estimate", error);
  }
  return { ok: true as const, id: (data as { id: number }).id, error: null };
}

/** Open drafts visible to the caller: own (field) or all (office). */
export async function listQuickEstimates() {
  const sess = await requireSess();
  const client = await db();
  const [estRes, itemsRes] = await Promise.all([
    client
      .from("quick_estimates")
      .select("*")
      .eq("workspace_id", sess.wsId)
      .eq("status", "draft")
      .order("id", { ascending: false }),
    client
      .from("line_items")
      .select("quick_estimate_id,status,qty,unit_price_cents")
      .eq("workspace_id", sess.wsId),
  ]);
  if (estRes.error) throw dbError("Listing quick estimates", estRes.error);
  if (itemsRes.error) throw dbError("Loading estimate lines", itemsRes.error);
  const totals = new Map<number, { cents: number; lines: number; drafts: number }>();
  for (const i of (itemsRes.data ?? []) as {
    quick_estimate_id: number | null;
    status: string;
    qty: number;
    unit_price_cents: number;
  }[]) {
    if (i.quick_estimate_id == null) continue;
    const t = totals.get(i.quick_estimate_id) ?? { cents: 0, lines: 0, drafts: 0 };
    t.cents += Math.round(Number(i.qty) * i.unit_price_cents);
    t.lines += 1;
    if (i.status === "draft") t.drafts += 1;
    totals.set(i.quick_estimate_id, t);
  }
  return {
    role: sess.role,
    estimates: ((estRes.data ?? []) as QuickEstimateRow[])
      .filter((r) => canSeeQuickEstimate(sess.role, sess.accountId, r))
      .map((r) => ({
        id: r.id,
        title: r.title,
        customerName: r.customer_name,
        customerPhone: r.customer_phone,
        address: r.address,
        creatorName: r.creator_name,
        isCreator: r.creator_account_id === sess.accountId,
        totalCents: totals.get(r.id)?.cents ?? 0,
        lineCount: totals.get(r.id)?.lines ?? 0,
        draftCount: totals.get(r.id)?.drafts ?? 0,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      })),
  };
}

const idRequest = z.object({ quickEstimateId: z.number().int() });

/** One draft with lines, photos (signed URLs), and notes. */
export async function getQuickEstimate(input: z.infer<typeof idRequest>) {
  const args = idRequest.parse(input);
  const sess = await requireSess();
  const row = await getQuickRow(sess, args.quickEstimateId);
  const client = await db();
  const [itemsRes, photosRes, notesRes] = await Promise.all([
    client
      .from("line_items")
      .select("*")
      .eq("quick_estimate_id", row.id)
      .eq("workspace_id", sess.wsId)
      .order("id", { ascending: true }),
    client
      .from("photos")
      .select("*")
      .eq("quick_estimate_id", row.id)
      .eq("workspace_id", sess.wsId)
      .order("id", { ascending: false }),
    client
      .from("voice_notes")
      .select("*")
      .eq("quick_estimate_id", row.id)
      .eq("workspace_id", sess.wsId)
      .order("id", { ascending: false }),
  ]);
  if (itemsRes.error) throw dbError("Loading estimate lines", itemsRes.error);
  if (photosRes.error) throw dbError("Loading photos", photosRes.error);
  if (notesRes.error) throw dbError("Loading notes", notesRes.error);
  const photos = await Promise.all(
    ((photosRes.data ?? []) as PhotoRow[]).map(async (ph) => ({
      id: ph.id,
      url: await storageAdapter.getUrl(ph.blob_key),
      kind: ph.kind,
      caption: ph.caption,
    })),
  );
  const items = (itemsRes.data ?? []) as LineItemRow[];
  return {
    role: sess.role,
    isCreator: row.creator_account_id === sess.accountId,
    estimate: {
      id: row.id,
      status: row.status,
      customerName: row.customer_name,
      customerPhone: row.customer_phone,
      address: row.address,
      title: row.title,
      description: row.description,
      creatorName: row.creator_name,
      convertedJobId: row.converted_job_id,
      createdAt: row.created_at,
    },
    lineItems: items.map((i) => ({
      id: i.id,
      description: i.description,
      qty: Number(i.qty),
      // Creator + office both see draft prices on a quick estimate.
      unitPriceCents: i.unit_price_cents,
      kind: i.kind,
      source: i.source,
      status: i.status,
      suggestedLowCents: i.suggested_low_cents ?? null,
      suggestedHighCents: i.suggested_high_cents ?? null,
      priceConfidence: i.price_confidence ?? null,
      priceBasis: i.price_basis ?? null,
    })),
    totalCents: items.reduce(
      (s, i) => s + Math.round(Number(i.qty) * i.unit_price_cents),
      0,
    ),
    photos,
    voiceNotes: ((notesRes.data ?? []) as VoiceNoteRow[]).map((n) => ({
      id: n.id,
      transcript: n.transcript,
      memberName: n.member_name,
      createdAt: n.created_at,
    })),
  };
}

const updateRequest = detailsRequest.extend({
  quickEstimateId: z.number().int(),
});

/** Edits the optional details. Creator or office, draft only. */
export async function updateQuickEstimate(
  input: z.infer<typeof updateRequest>,
) {
  const args = updateRequest.parse(input);
  const sess = await requireSess();
  const row = await getQuickRow(sess, args.quickEstimateId);
  requireDraft(row);
  const client = await db();
  const { error } = await client
    .from("quick_estimates")
    .update({
      customer_name: args.customerName.trim(),
      customer_phone: args.customerPhone.trim(),
      address: args.address.trim(),
      title: args.title.trim(),
      description: args.description.trim(),
    })
    .eq("id", row.id)
    .eq("workspace_id", sess.wsId);
  if (error) throw dbError("Saving the quick estimate", error);
  return { ok: true as const };
}

const saveLineRequest = z.object({
  id: z.number().int().nullable(),
  quickEstimateId: z.number().int(),
  description: z.string().min(1).max(300),
  qty: z.number().positive().max(100000),
  unitPriceCents: z.number().int().min(0),
  kind: z.enum(["labor", "material", "other"]),
});

/**
 * Adds/edits a manual line. Always lands as a draft — office approves
 * before anything is sent, whoever created the estimate.
 */
export async function saveQuickLineItem(
  input: z.infer<typeof saveLineRequest>,
) {
  const args = saveLineRequest.parse(input);
  const sess = await requireSess();
  const row = await getQuickRow(sess, args.quickEstimateId);
  requireDraft(row);
  const client = await db();
  const values = {
    description: args.description.trim(),
    qty: args.qty,
    unit_price_cents: args.unitPriceCents,
    kind: args.kind,
    status: "draft" as const,
  };
  if (args.id != null) {
    const { data, error } = await client
      .from("line_items")
      .update(values)
      .eq("id", args.id)
      .eq("quick_estimate_id", row.id)
      .eq("workspace_id", sess.wsId)
      .select("id");
    if (error) throw dbError("Saving the line item", error);
    if (!data || data.length === 0) throw new Error("That line item is gone.");
    return { id: args.id, status: "draft" as const };
  }
  const { data, error } = await client
    .from("line_items")
    .insert({
      workspace_id: sess.wsId,
      job_id: null,
      quick_estimate_id: row.id,
      source: "manual",
      ...values,
    })
    .select("id")
    .single();
  if (error) throw dbError("Saving the line item", error);
  return { id: (data as { id: number }).id, status: "draft" as const };
}

const lineIdRequest = z.object({
  quickEstimateId: z.number().int(),
  lineItemId: z.number().int(),
});

/** Removes a draft line. Creator or office. */
export async function deleteQuickLineItem(
  input: z.infer<typeof lineIdRequest>,
) {
  const args = lineIdRequest.parse(input);
  const sess = await requireSess();
  const row = await getQuickRow(sess, args.quickEstimateId);
  requireDraft(row);
  const client = await db();
  const { error } = await client
    .from("line_items")
    .delete()
    .eq("id", args.lineItemId)
    .eq("quick_estimate_id", row.id)
    .eq("workspace_id", sess.wsId);
  if (error) throw dbError("Removing the line item", error);
  return { ok: true as const };
}

/** Approves one line, or all draft lines when lineItemId is null. Office only. */
const approveRequest = z.object({
  quickEstimateId: z.number().int(),
  lineItemId: z.number().int().nullable(),
});

export async function approveQuickLineItems(
  input: z.infer<typeof approveRequest>,
) {
  const args = approveRequest.parse(input);
  const sess = await requireSess();
  if (!canApproveQuickLines(sess.role)) requireOffice(sess);
  const row = await getQuickRow(sess, args.quickEstimateId);
  requireDraft(row);
  const client = await db();
  let query = client
    .from("line_items")
    .update({ status: "approved" })
    .eq("quick_estimate_id", row.id)
    .eq("workspace_id", sess.wsId)
    .eq("status", "draft");
  if (args.lineItemId != null) query = query.eq("id", args.lineItemId);
  const { data, error } = await query.select("id");
  if (error) throw dbError("Approving the line items", error);
  return { ok: true as const, approved: (data ?? []).length };
}

const addNoteRequest = z.object({
  quickEstimateId: z.number().int(),
  transcript: z.string().min(1).max(5000),
});

/**
 * Talk/type the work; the Advisor drafts lines (latest 4 photos ride
 * along). Prices only from the note or the price book, never invented.
 * Creator or office.
 */
export async function addQuickVoiceNote(
  input: z.infer<typeof addNoteRequest>,
) {
  const args = addNoteRequest.parse(input);
  const sess = await requireSess();
  const row = await getQuickRow(sess, args.quickEstimateId);
  requireDraft(row);
  return applyVoiceNoteToTarget(
    sess,
    { quickEstimateId: row.id },
    args.transcript.trim(),
    sess.actorName,
  );
}

const addPhotoRequest = z.object({
  quickEstimateId: z.number().int(),
  caption: z.string().max(200),
  dataBase64: z.string().min(1),
  mimeType: z.string(),
});

/** Adds a site photo to the draft. Creator or office. */
export async function addQuickPhoto(input: z.infer<typeof addPhotoRequest>) {
  const args = addPhotoRequest.parse(input);
  const sess = await requireSess();
  const row = await getQuickRow(sess, args.quickEstimateId);
  requireDraft(row);
  if (!["image/jpeg", "image/png", "image/webp"].includes(args.mimeType)) {
    throw new Error("Photos must be JPEG, PNG or WebP images.");
  }
  const approxBytes = Math.floor((args.dataBase64.length * 3) / 4);
  const used = Number(sess.workspace.storage_used_bytes ?? 0);
  if (used + approxBytes > workspaceStorageCapBytes()) {
    throw new Error(
      "This business is out of photo storage — delete some old photos or raise the cap before uploading more.",
    );
  }
  return applyPhotoToTarget(
    sess,
    { quickEstimateId: row.id },
    "site",
    args.caption.trim(),
    args.dataBase64,
    args.mimeType,
  );
}

/** Discards a draft: lines/notes/photos removed, row kept as discarded. */
export async function discardQuickEstimate(
  input: z.infer<typeof idRequest>,
) {
  const args = idRequest.parse(input);
  const sess = await requireSess();
  const row = await getQuickRow(sess, args.quickEstimateId);
  requireDraft(row);
  const client = await db();
  const { data: photoRows } = await client
    .from("photos")
    .select("blob_key,size_bytes")
    .eq("quick_estimate_id", row.id)
    .eq("workspace_id", sess.wsId);
  for (const table of ["line_items", "voice_notes", "photos"] as const) {
    const { error } = await client
      .from(table)
      .delete()
      .eq("quick_estimate_id", row.id)
      .eq("workspace_id", sess.wsId);
    if (error) throw dbError("Discarding the quick estimate", error);
  }
  const { error } = await client
    .from("quick_estimates")
    .update({ status: "discarded" })
    .eq("id", row.id)
    .eq("workspace_id", sess.wsId);
  if (error) throw dbError("Discarding the quick estimate", error);
  let freed = 0;
  for (const p of (photoRows ?? []) as { blob_key: string; size_bytes?: number | null }[]) {
    freed += Number(p.size_bytes ?? 0);
    await storageAdapter.remove(p.blob_key).catch(() => undefined);
  }
  if (freed > 0) {
    try {
      const used = Number(sess.workspace.storage_used_bytes ?? 0);
      await adminDb()
        .from("workspaces")
        .update({ storage_used_bytes: Math.max(0, used - freed) })
        .eq("id", sess.wsId);
    } catch {
      // Accounting is advisory.
    }
  }
  return { ok: true as const };
}

const convertRequest = z.object({
  quickEstimateId: z.number().int(),
  customerId: z.number().int().nullable(),
  customerName: z.string().max(120),
  customerPhone: z.string().max(40),
  address: z.string().max(300),
  title: z.string().max(160),
});

/**
 * Converts the draft to a customer + job assigned to its creator, in
 * one transaction (RPC). Counts against the free job limit. Refusals
 * are returned, not thrown, so the plain message reaches the phone.
 */
export async function convertQuickEstimate(
  input: z.infer<typeof convertRequest>,
) {
  const args = convertRequest.parse(input);
  const sess = await requireSess();
  const row = await getQuickRow(sess, args.quickEstimateId);
  requireDraft(row);
  if (args.customerId == null && !args.customerName.trim() && !row.customer_name.trim()) {
    return {
      ok: false as const,
      jobId: null,
      customerId: null,
      error: "Add the customer name first — a job needs a customer.",
    };
  }
  const { data, error } = await adminDb().rpc("convert_quick_estimate", {
    p_quick_id: row.id,
    p_workspace_id: sess.wsId,
    p_actor_account_id: sess.accountId,
    p_customer_id: args.customerId,
    p_customer_name: args.customerName.trim() || row.customer_name,
    p_customer_phone: args.customerPhone.trim() || row.customer_phone,
    p_address: args.address.trim() || row.address,
    p_title: args.title.trim() || row.title,
  });
  if (error) {
    if (/Free plan limit reached/i.test(error.message)) {
      return {
        ok: false as const,
        jobId: null,
        customerId: null,
        error:
          "You've used your free jobs this month, so this estimate can't become a job yet. In Setup → Subscription & Billing you can start two months free — no card required — or subscribe. The draft stays saved either way.",
      };
    }
    return {
      ok: false as const,
      jobId: null,
      customerId: null,
      error: `Couldn't convert this estimate: ${error.message}`,
    };
  }
  const result = (Array.isArray(data) ? data[0] : data) as
    | { job_id: number; customer_id: number }
    | undefined;
  if (!result) {
    return {
      ok: false as const,
      jobId: null,
      customerId: null,
      error: "Couldn't convert this estimate. Please try again.",
    };
  }
  return {
    ok: true as const,
    jobId: result.job_id,
    customerId: result.customer_id,
    error: null,
  };
}

// Line items, costs, voice notes, photos — the standalone port of
// v2's §4.5 group.
//
// OFFICE GATING (CHANGE from v2 — the gap in INVENTORY.md §10.1.1):
// - Approval is office-only end to end: anything a field member adds
//   (manual form or price book) lands as a draft for office review,
//   same as voice-note drafts. Field members cannot edit or approve
//   approved items. Office-added items are approved immediately.
// - Deleting a line item (draft or approved) REQUIRES office.
// - Deleting a cost or a photo REQUIRES office in the standalone
//   (v2 allowed any role; the task brief gates deletes on office).
//   See BACKEND.md "Decisions" — this deliberately differs from
//   ARCHITECTURE.md §5's per-table RLS sketch for costs/photos.
// - `deletePhoto` also removes the Storage object and decrements the
//   storage counter (CHANGE from v2, which orphaned the blob).

"use server";

import { z } from "zod";
import {
  adminDb,
  appendLedger,
  applyCost,
  applyPhoto,
  applyVoiceNote,
  db,
  dbError,
  getJobRow,
  logEvent,
} from "@/lib/db/helpers";
import { requireOffice, requireSess, workspaceFeatures } from "@/lib/db/session";
import { runOverrunCheck } from "@/lib/advisor/checks";
import { storageAdapter } from "@/lib/adapters/storage";
import { workspaceStorageCapBytes } from "@/lib/env";
import type { LineItemRow } from "@/lib/db/types";

const saveLineItemRequest = z.object({
  id: z.number().int().nullable(),
  jobId: z.number().int(),
  description: z.string().min(1).max(300),
  qty: z.number().positive().max(100000),
  unitPriceCents: z.number().int().min(0),
  kind: z.enum(["labor", "material", "other"]),
  status: z.enum(["draft", "approved"]),
});

/**
 * Adds a line item to a job's quote, or updates one. Approving a draft
 * is recorded in the job's history — and requires office.
 */
export async function saveLineItem(input: z.infer<typeof saveLineItemRequest>) {
  const args = saveLineItemRequest.parse(input);
  const sess = await requireSess();
  const client = await db();
  await getJobRow(sess, args.jobId);
  // Field-added items wait for office approval — except the owner's
  // own adds when approvals are turned off (solo preset). Field
  // helpers still draft, and field never sets prices either way.
  const autoApprove =
    sess.role === "office" ||
    (sess.isOwner && !workspaceFeatures(sess.workspace).approvals);
  const status = autoApprove ? args.status : "draft";
  const values = {
    description: args.description.trim(),
    qty: args.qty,
    // Field never sets a price: new field items start unpriced (the
    // office prices them at approval); on edit the existing price is
    // preserved below so a field edit can't wipe an office price.
    unit_price_cents: sess.role === "office" ? args.unitPriceCents : 0,
    kind: args.kind,
    status,
  };
  if (args.id != null) {
    const { data: existing, error: exErr } = await client
      .from("line_items")
      .select("*")
      .eq("id", args.id)
      .eq("workspace_id", sess.wsId)
      .maybeSingle();
    if (exErr) throw dbError("Loading the line item", exErr);
    const before = (existing as LineItemRow | null) ?? null;
    if (before && before.status === "approved" && sess.role !== "office") {
      throw new Error("That item is already approved — ask the office to change it.");
    }
    if (before && before.status === "draft" && status === "approved" && !autoApprove) {
      requireOffice(sess);
    }
    if (before && sess.role !== "office") {
      values.unit_price_cents = before.unit_price_cents;
    }
    const { error } = await client
      .from("line_items")
      .update(values)
      .eq("id", args.id)
      .eq("workspace_id", sess.wsId);
    if (error) throw dbError("Saving the line item", error);
    if (before && before.status === "draft" && status === "approved") {
      await logEvent(sess, args.jobId, "item_approved", `Approved: ${values.description}`);
    } else {
      await logEvent(sess, args.jobId, "item_edited", `Item updated: ${values.description}`);
    }
    return { id: args.id, status };
  }
  const { data: inserted, error } = await client
    .from("line_items")
    .insert({ workspace_id: sess.wsId, job_id: args.jobId, source: "manual", ...values })
    .select("id")
    .single();
  if (error) throw dbError("Saving the line item", error);
  const row = inserted as { id: number };
  await logEvent(
    sess,
    args.jobId,
    "item_added",
    status === "draft"
      ? `Draft item sent for office review: ${values.description}`
      : `Item added: ${values.description}`,
  );
  return { id: row.id, status };
}

const deleteLineItemRequest = z.object({ lineItemId: z.number().int() });

/**
 * Removes a line item. Removing a draft counts as rejecting it; both
 * are recorded in the job's history. Office only. Silent ok when the
 * row is already gone.
 */
export async function deleteLineItem(input: z.infer<typeof deleteLineItemRequest>) {
  const args = deleteLineItemRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const client = await db();
  const { data: row, error } = await client
    .from("line_items")
    .select("*")
    .eq("id", args.lineItemId)
    .eq("workspace_id", sess.wsId)
    .maybeSingle();
  if (error) throw dbError("Loading the line item", error);
  if (row) {
    const item = row as LineItemRow;
    const { error: delErr } = await client
      .from("line_items")
      .delete()
      .eq("id", args.lineItemId)
      .eq("workspace_id", sess.wsId);
    if (delErr) throw dbError("Deleting the line item", delErr);
    if (item.job_id != null) await logEvent(
      sess,
      item.job_id,
      item.status === "draft" ? "item_rejected" : "item_removed",
      item.status === "draft"
        ? `Draft rejected: ${item.description}`
        : `Item removed: ${item.description}`,
    );
  }
  return { ok: true as const };
}

const addCostRequest = z.object({
  jobId: z.number().int(),
  description: z.string().min(1).max(300),
  amountCents: z.number().int().min(0),
  kind: z.enum(["material", "labor", "other"]),
});

/**
 * Records a job cost and appends it to the money ledger and the job's
 * history. Any role. Afterwards the Advisor overrun check runs (it
 * never blocks the cost save — a check failure is logged, not thrown).
 */
export async function addCost(input: z.infer<typeof addCostRequest>) {
  const args = addCostRequest.parse(input);
  const sess = await requireSess();
  await getJobRow(sess, args.jobId);
  const id = await applyCost(sess, args.jobId, args.description.trim(), args.amountCents, args.kind);
  try {
    await runOverrunCheck(sess, args.jobId);
  } catch (e) {
    console.error("Advisor overrun check failed after cost add:", e);
  }
  return { id };
}

const deleteCostRequest = z.object({ costId: z.number().int() });

/**
 * Removes a cost entry and appends an offsetting adjustment to the
 * ledger (the ledger itself is never edited). Office only. Silent ok
 * when the row is already gone.
 */
export async function deleteCost(input: z.infer<typeof deleteCostRequest>) {
  const args = deleteCostRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const client = await db();
  const { data: row, error } = await client
    .from("costs")
    .select("*")
    .eq("id", args.costId)
    .eq("workspace_id", sess.wsId)
    .maybeSingle();
  if (error) throw dbError("Loading the cost", error);
  if (row) {
    const cost = row as { id: number; job_id: number; description: string; amount_cents: number };
    await appendLedger(sess, {
      jobId: cost.job_id,
      invoiceId: null,
      type: "adjustment",
      amountCents: cost.amount_cents,
      note: `Removed cost: ${cost.description}`,
    });
    const { error: delErr } = await client
      .from("costs")
      .delete()
      .eq("id", args.costId)
      .eq("workspace_id", sess.wsId);
    if (delErr) throw dbError("Deleting the cost", delErr);
    await logEvent(sess, cost.job_id, "cost_removed", `Cost removed: ${cost.description}`);
  }
  return { ok: true as const };
}

const addVoiceNoteRequest = z.object({
  jobId: z.number().int(),
  transcript: z.string().min(1).max(5000),
  memberName: z.string().max(80),
  draftItems: z.boolean().optional(),
});

/**
 * Saves a field voice-note transcript on a job and uses the Advisor to
 * turn it into draft line items for the office to approve — prices are
 * only taken from the note itself, never invented. Any role.
 */
export async function addVoiceNote(input: z.infer<typeof addVoiceNoteRequest>) {
  const args = addVoiceNoteRequest.parse(input);
  const sess = await requireSess();
  await getJobRow(sess, args.jobId);
  return applyVoiceNote(
    sess,
    args.jobId,
    args.transcript.trim(),
    args.memberName.trim() || sess.actorName,
    args.draftItems ?? true,
  );
}

const addPhotoRequest = z.object({
  jobId: z.number().int(),
  kind: z.enum(["before", "after", "receipt", "site"]),
  caption: z.string().max(200),
  dataBase64: z.string().min(1),
  mimeType: z.string(),
});

/**
 * Uploads a job photo (before/after/receipt/site) through the storage
 * provider and files it on the job. MIME allowlist JPEG/PNG/WebP; the
 * client resizes to max edge 1400px, JPEG 0.82 before sending; the
 * server enforces the 10 MB cap and the per-workspace storage cap
 * (default 5 GB). Any role.
 */
export async function addPhoto(input: z.infer<typeof addPhotoRequest>) {
  const args = addPhotoRequest.parse(input);
  const sess = await requireSess();
  await getJobRow(sess, args.jobId);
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
  return applyPhoto(sess, args.jobId, args.kind, args.caption.trim(), args.dataBase64, args.mimeType);
}

const deletePhotoRequest = z.object({ photoId: z.number().int() });

/**
 * Removes a photo from a job AND its stored object (v2 orphaned the
 * blob). Office only.
 */
export async function deletePhoto(input: z.infer<typeof deletePhotoRequest>) {
  const args = deletePhotoRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const client = await db();
  const { data: row, error } = await client
    .from("photos")
    .select("*")
    .eq("id", args.photoId)
    .eq("workspace_id", sess.wsId)
    .maybeSingle();
  if (error) throw dbError("Loading the photo", error);
  if (row) {
    const photo = row as { blob_key: string; size_bytes?: number | null };
    const { error: delErr } = await client
      .from("photos")
      .delete()
      .eq("id", args.photoId)
      .eq("workspace_id", sess.wsId);
    if (delErr) throw dbError("Deleting the photo", delErr);
    await storageAdapter.remove(photo.blob_key).catch(() => undefined);
    try {
      const admin = adminDb();
      const used = Number(sess.workspace.storage_used_bytes ?? 0);
      await admin
        .from("workspaces")
        .update({
          storage_used_bytes: Math.max(0, used - Number(photo.size_bytes ?? 0)),
        })
        .eq("id", sess.wsId);
    } catch {
      // Accounting is advisory.
    }
  }
  return { ok: true as const };
}

const addLineItemFromPriceBookRequest = z.object({
  jobId: z.number().int(),
  priceBookItemId: z.number().int(),
  qty: z.number().positive().max(100000),
});

/**
 * Adds a quote line item priced from a price-book item, stamped with
 * that book's version. Office adds are approved immediately; field
 * adds land as drafts for office review. Any role.
 */
export async function addLineItemFromPriceBook(
  input: z.infer<typeof addLineItemFromPriceBookRequest>,
) {
  const args = addLineItemFromPriceBookRequest.parse(input);
  const sess = await requireSess();
  const client = await db();
  await getJobRow(sess, args.jobId);
  const { data: item, error } = await client
    .from("price_book_items")
    .select("*")
    .eq("id", args.priceBookItemId)
    .eq("workspace_id", sess.wsId)
    .maybeSingle();
  if (error) throw dbError("Loading the price-book item", error);
  if (!item) throw new Error("That price-book item is gone.");
  const pbItem = item as {
    id: number;
    price_book_id: number;
    description: string;
    unit_price_cents: number;
    kind: "labor" | "material" | "other";
  };
  const { data: books } = await client
    .from("price_books")
    .select("version")
    .eq("id", pbItem.price_book_id)
    .maybeSingle();
  const { data: inserted, error: insErr } = await client
    .from("line_items")
    .insert({
      workspace_id: sess.wsId,
      job_id: args.jobId,
      description: pbItem.description,
      qty: args.qty,
      unit_price_cents: pbItem.unit_price_cents,
      kind: pbItem.kind,
      source: "price_book",
      status:
        sess.role === "office" ||
        (sess.isOwner && !workspaceFeatures(sess.workspace).approvals)
          ? "approved"
          : "draft",
      price_book_version: (books as { version?: number } | null)?.version ?? null,
    })
    .select("id")
    .single();
  if (insErr) throw dbError("Adding the item", insErr);
  const row = inserted as { id: number };
  const pbStatus =
    sess.role === "office" ||
    (sess.isOwner && !workspaceFeatures(sess.workspace).approvals)
      ? "approved"
      : "draft";
  await logEvent(
    sess,
    args.jobId,
    "item_added",
    pbStatus === "approved"
      ? `Item added from price book: ${pbItem.description}`
      : `Draft item from price book sent for office review: ${pbItem.description}`,
  );
  return { id: row.id, status: pbStatus };
}

const resetEstimateRequest = z.object({ jobId: z.number().int() });

/**
 * Clears every estimate line item (draft + approved) so the office can
 * start the estimate over — changed minds shouldn't need one-by-one
 * deletes. Office only. Blocked when invoices exist (the estimate and
 * the invoice would disagree; edit lines individually instead).
 * Issued/frozen estimate copies are never touched.
 */
export async function resetEstimate(input: z.infer<typeof resetEstimateRequest>) {
  const args = resetEstimateRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  await getJobRow(sess, args.jobId);
  const client = await db();
  const { data: invs, error: invErr } = await client
    .from("invoices")
    .select("id")
    .eq("job_id", args.jobId)
    .eq("workspace_id", sess.wsId)
    .limit(1);
  if (invErr) throw dbError("Checking the job's invoices", invErr);
  if (invs && invs.length > 0) {
    throw new Error(
      "This job already has an invoice, so the estimate can't be wiped — the invoice was built from it. Edit or remove lines one at a time instead; the issued invoice copy won't change.",
    );
  }
  const { data: removed, error } = await client
    .from("line_items")
    .delete()
    .eq("job_id", args.jobId)
    .eq("workspace_id", sess.wsId)
    .select("id");
  if (error) throw dbError("Resetting the estimate", error);
  const count = (removed ?? []).length;
  await logEvent(sess, args.jobId, "item_removed", `Estimate reset — ${count} line item${count === 1 ? "" : "s"} cleared to start over`);
  return { ok: true as const, removed: count };
}

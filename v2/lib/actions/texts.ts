// Client text actions — the standalone port of v2's §4.7 group.
// deleteClientUpdate is OFFICE ONLY in the standalone (CHANGE from
// v2's any-role — the task brief gates deletes on office).
// Everything else is any role. The SMS adapter is draft-only, so
// sendClientUpdate never marks a draft sent today.

"use server";

import { z } from "zod";
import {
  db,
  dbError,
  getCustomerRow,
  getJobRow,
  invoicePaidCents,
  jobTotals,
  logEvent,
} from "@/lib/db/helpers";
import { requireOffice, requireSess, workspaceFeatures, type Sess } from "@/lib/db/session";
import { dollars } from "@/lib/money";
import { smsAdapter } from "@/lib/adapters/sms";
import type { ClientUpdateRow } from "@/lib/db/types";

const draftClientUpdateRequest = z.object({
  jobId: z.number().int(),
  kind: z.enum(["estimate", "en_route", "milestone", "payment", "custom"]),
  message: z.string().max(1000),
});

/**
 * Builds a ready-to-send client text (estimate ready, on the way,
 * milestone, payment reminder, or a custom message) and saves it as a
 * draft on the job. Templates use first name + business name + job
 * title. Custom requires a message. Channel is the SMS adapter name
 * (`draft_only`); status starts `draft`. Any role.
 */
export async function draftClientUpdate(input: z.infer<typeof draftClientUpdateRequest>) {
  const args = draftClientUpdateRequest.parse(input);
  const sess = await requireSess();
  if (!workspaceFeatures(sess.workspace).customerTexts) {
    throw new Error("Customer texts are turned off for this business — turn them on in Setup → Features.");
  }
  // Estimate/payment templates quote dollar figures — office only.
  // Field can still draft on-our-way / progress / custom texts.
  if (args.kind === "estimate" || args.kind === "payment") {
    requireOffice(sess);
  }
  const job = await getJobRow(sess, args.jobId);
  const client = await db();
  const biz = sess.workspace.business_name?.trim() || "us";
  const cust = await getCustomerRow(sess, job.customer_id);
  const first = (cust?.name ?? "").split(" ")[0] || "there";
  const totals = await jobTotals(sess, args.jobId);
  let message = args.message.trim();
  if (!message) {
    if (args.kind === "estimate") {
      message = `Hi ${first}, this is ${biz}. Your estimate for "${job.title}" is ready: ${dollars(totals.quoteCents)}. Reply here with any questions — happy to walk through it.`;
    } else if (args.kind === "en_route") {
      message = `Hi ${first}, this is ${biz}. We're on our way for "${job.title}". See you soon!`;
    } else if (args.kind === "milestone") {
      message = `Hi ${first}, quick update from ${biz} on "${job.title}": work is coming along well. We'll let you know as soon as it's wrapped up.`;
    } else if (args.kind === "payment") {
      const { data: invs } = await client
        .from("invoices")
        .select("*")
        .eq("job_id", job.id)
        .eq("workspace_id", sess.wsId)
        .order("id", { ascending: false });
      const inv = (invs ?? [])[0] as
        | { id: number; number: string; total_cents: number }
        | undefined;
      let balance = totals.quoteCents;
      if (inv) balance = inv.total_cents - (await invoicePaidCents(sess, inv.id));
      message = `Hi ${first}, this is ${biz}. Friendly reminder: invoice ${inv?.number ?? ""} for "${job.title}" has a balance of ${dollars(balance)}. Let us know if you'd like to pay by card, check or cash — thank you!`;
    } else {
      throw new Error("Write the message for a custom update.");
    }
  }
  const { data: inserted, error } = await client
    .from("client_updates")
    .insert({
      workspace_id: sess.wsId,
      job_id: args.jobId,
      kind: args.kind,
      message,
      channel: smsAdapter.name,
      status: "draft",
    })
    .select("id")
    .single();
  if (error) throw dbError("Saving the draft", error);
  const row = inserted as { id: number };
  await logEvent(sess, args.jobId, "text_drafted", "Customer text drafted");
  return { updateId: row.id, message };
}

const updateIdRequest = z.object({ updateId: z.number().int() });

async function loadUpdate(sess: Sess, updateId: number) {
  const client = await db();
  const { data, error } = await client
    .from("client_updates")
    .select("*")
    .eq("id", updateId)
    .eq("workspace_id", sess.wsId)
    .maybeSingle();
  if (error) throw dbError("Loading the draft", error);
  if (!data) throw new Error("Draft not found.");
  return data as ClientUpdateRow;
}

/**
 * Sends a client text through the SMS provider. With no SMS service
 * connected, the provider reports it stays a draft — nothing is
 * silently faked as sent. Only marks `sent` when `delivered` is true.
 */
export async function sendClientUpdate(input: z.infer<typeof updateIdRequest>) {
  const args = updateIdRequest.parse(input);
  const sess = await requireSess();
  const upd = await loadUpdate(sess, args.updateId);
  if (upd.kind === "estimate" || upd.kind === "payment") {
    requireOffice(sess);
  }
  const job = await getJobRow(sess, upd.job_id);
  const cust = await getCustomerRow(sess, job.customer_id);
  const result = await smsAdapter.send({
    toPhone: cust?.phone ?? "",
    message: upd.message,
  });
  if (result.delivered) {
    const client = await db();
    const { error } = await client
      .from("client_updates")
      .update({ status: "sent" })
      .eq("id", upd.id)
      .eq("workspace_id", sess.wsId);
    if (error) throw dbError("Marking the text sent", error);
    await logEvent(sess, upd.job_id, "text_sent", "Customer text sent");
  }
  return result;
}

/** Marks a client text draft as sent (user texted it from their own phone). */
export async function markUpdateSent(input: z.infer<typeof updateIdRequest>) {
  const args = updateIdRequest.parse(input);
  const sess = await requireSess();
  const upd = await loadUpdate(sess, args.updateId);
  if (upd.kind === "estimate" || upd.kind === "payment") {
    requireOffice(sess);
  }
  const client = await db();
  const { error } = await client
    .from("client_updates")
    .update({ status: "sent" })
    .eq("id", args.updateId)
    .eq("workspace_id", sess.wsId);
  if (error) throw dbError("Marking the text sent", error);
  await logEvent(sess, upd.job_id, "text_sent", "Customer text marked sent");
  return { ok: true as const };
}

/** Deletes a client text draft from a job. Office only. */
export async function deleteClientUpdate(input: z.infer<typeof updateIdRequest>) {
  const args = updateIdRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const client = await db();
  const { error } = await client
    .from("client_updates")
    .delete()
    .eq("id", args.updateId)
    .eq("workspace_id", sess.wsId);
  if (error) throw dbError("Deleting the draft", error);
  return { ok: true as const };
}

// Offline sync actions — the standalone port of v2's §4.9 group, plus
// the conflict rule from ARCHITECTURE.md §7.1 (new in the standalone).
//
// Idempotency (unchanged from v2): the server dedupes on
// (workspace_id, client_id); already-`applied` ⇒ `skipped`, never
// re-applied. `sync_refs` maps offline-created customer/job refs to
// real ids (unique on (workspace_id, entity, client_ref) — fixed from
// v2, whose index omitted `entity`).
//
// CONFLICT RULE (new — v2 had none, it failed the capture outright):
// - Voice notes, photos, costs, notes only ever ADD rows: they never
//   conflict and always apply.
// - Money fields are office-wins: no queued kind writes money fields.
// - A queued `status_change` applies normally when its transition is
//   still legal. When it is NOT legal — or when the capture carries a
//   `baseStatus` that no longer matches the server status — the capture
//   is marked `failed` AND a row is written to `sync_conflicts`
//   (never a silent overwrite, never a silent fail). An office member
//   resolves it in Setup: Keep office version, or Apply field change
//   (applied through the normal state machine, with a job event).
// - A queued job whose customer hasn't synced yet stays
//   `failed`-retryable ("…hasn't synced yet — it will retry"), never a
//   conflict. Captures apply in queue order.
// - A queued job on a FREE workspace counts toward the 5-jobs-per-month
//   limit exactly like an online job (same check as saveJob). The sixth
//   job in a month is refused with the limit message and stays `failed`
//   until the month resets or the workspace upgrades.
// - NOTE: there is no queued `job_edit` capture kind in v2 (job edits
//   are online-only), so `sync_conflicts.kind = 'job_edit'` is reserved
//   for a future capture kind; only `status_change` conflicts are
//   produced today.

"use server";

import { z } from "zod";
import {
  adminDb,
  applyCost,
  applyCustomerCreate,
  applyJobCreate,
  applyPhoto,
  applyStatusTransition,
  applyVoiceNote,
  assertFreeJobLimit,
  db,
  dbError,
  getJobRow,
  JOB_STATUSES,
  logEvent,
} from "@/lib/db/helpers";
import { requireOffice, requireSess, type Sess } from "@/lib/db/session";
import type { JobStatus, SyncKind } from "@/lib/db/types";

const captureRequest = z.object({
  clientId: z.string().min(1).max(120),
  kind: z.enum(["voice_note", "photo", "cost", "status_change", "note", "customer", "job"]),
  payload: z.record(z.string(), z.unknown()),
});

const pushCapturesRequest = z.object({
  captures: z.array(captureRequest).max(100),
});

/** Offline-first sync: applies each queued capture, retry-safe. */
export async function pushCaptures(input: z.infer<typeof pushCapturesRequest>) {
  const args = pushCapturesRequest.parse(input);
  const sess = await requireSess();
  const admin = adminDb();
  const results: { clientId: string; status: "applied" | "skipped" | "failed"; error: string | null }[] = [];

  const resolveRef = async (ref: string, entity: "customer" | "job"): Promise<number | null> => {
    const { data, error } = await admin
      .from("sync_refs")
      .select("entity_id")
      .eq("workspace_id", sess.wsId)
      .eq("client_ref", ref)
      .eq("entity", entity)
      .maybeSingle();
    if (error) throw dbError("Resolving the offline reference", error);
    return (data as { entity_id?: number } | null)?.entity_id ?? null;
  };
  const saveRef = async (ref: string, entity: "customer" | "job", entityId: number) => {
    const existing = await resolveRef(ref, entity);
    if (existing != null) return;
    const { error } = await admin.from("sync_refs").insert({
      workspace_id: sess.wsId,
      client_ref: ref,
      entity,
      entity_id: entityId,
    });
    if (error) throw dbError("Saving the offline reference", error);
  };

  for (const cap of args.captures) {
    const { data: existingRows, error: exErr } = await admin
      .from("sync_outbox")
      .select("*")
      .eq("workspace_id", sess.wsId)
      .eq("client_id", cap.clientId)
      .maybeSingle();
    if (exErr) {
      results.push({ clientId: cap.clientId, status: "failed", error: `Could not queue the capture: ${exErr.message}` });
      continue;
    }
    const existing = existingRows as
      | { id: number; status: string }
      | null;
    if (existing?.status === "applied") {
      results.push({ clientId: cap.clientId, status: "skipped", error: null });
      continue;
    }
    let outboxId: number;
    if (existing) {
      outboxId = existing.id;
    } else {
      const { data: inserted, error: insErr } = await admin
        .from("sync_outbox")
        .insert({
          workspace_id: sess.wsId,
          client_id: cap.clientId,
          kind: cap.kind,
          payload_json: cap.payload,
          status: "pending",
        })
        .select("id")
        .single();
      if (insErr) {
        results.push({ clientId: cap.clientId, status: "failed", error: "Could not queue the capture." });
        continue;
      }
      outboxId = (inserted as { id: number }).id;
    }

    try {
      const p = cap.payload as Record<string, unknown>;
      if (cap.kind === "customer") {
        const ref = String(p.clientRef ?? cap.clientId);
        const already = await resolveRef(ref, "customer");
        if (already == null) {
          const name = String(p.name ?? "").trim();
          if (!name) throw new Error("The queued customer has no name.");
          const id = await applyCustomerCreate(sess, {
            name,
            phone: String(p.phone ?? "").trim(),
            email: String(p.email ?? "").trim(),
            address: String(p.address ?? "").trim(),
            notes: String(p.notes ?? "").trim(),
          });
          await saveRef(ref, "customer", id);
        }
      } else if (cap.kind === "job") {
        const ref = String(p.clientRef ?? cap.clientId);
        const already = await resolveRef(ref, "job");
        if (already == null) {
          let customerId = Number(p.customerId);
          if (!Number.isFinite(customerId) || customerId <= 0) {
            const custRef = String(p.customerClientRef ?? "");
            const resolved = custRef ? await resolveRef(custRef, "customer") : null;
            if (resolved == null) {
              throw new Error("The customer for this queued job hasn't synced yet — it will retry.");
            }
            customerId = resolved;
          }
          const client = await db();
          const { data: cust, error: custErr } = await client
            .from("customers")
            .select("id")
            .eq("id", customerId)
            .eq("workspace_id", sess.wsId)
            .maybeSingle();
          if (custErr) throw dbError("Checking the customer", custErr);
          if (!cust) throw new Error("The customer for this queued job wasn't found.");
          const title = String(p.title ?? "").trim();
          if (!title) throw new Error("The queued job has no title.");
          // Free-tier limit (same check as the online saveJob): a free
          // workspace that already used its 4 jobs this month gets this
          // capture refused, not silently created. The outbox row stays
          // `failed` with the limit message, so the job is queued until
          // the month resets or the workspace upgrades — the next sync
          // then applies it, and the client-id dedupe means it is never
          // created twice. Counted fresh per capture, so jobs applied
          // earlier in this same push already count.
          await assertFreeJobLimit(sess, await db());
          const schedRaw = p.scheduledDate;
          const id = await applyJobCreate(sess, {
            customerId,
            title,
            description: String(p.description ?? "").trim(),
            address: String(p.address ?? "").trim(),
            scheduledDate: typeof schedRaw === "string" && schedRaw ? schedRaw : null,
          });
          await saveRef(ref, "job", id);
        }
      } else {
        // Captures that hang off an existing job: resolve by server id,
        // or by the client ref of a job created offline.
        let jobId = Number(p.jobId);
        if (!Number.isFinite(jobId) || jobId <= 0) {
          const jobRef = String(p.jobClientRef ?? "");
          const resolved = jobRef ? await resolveRef(jobRef, "job") : null;
          if (resolved == null) {
            throw new Error("Capture is missing its job, or the job hasn't synced yet.");
          }
          jobId = resolved;
        }
        const job = await getJobRow(sess, jobId);
        if (cap.kind === "voice_note" || cap.kind === "note") {
          await applyVoiceNote(
            sess,
            jobId,
            String(p.transcript ?? ""),
            String(p.memberName ?? "") || sess.actorName,
            p.draftItems !== false,
          );
        } else if (cap.kind === "cost") {
          const kind = String(p.kind ?? "material");
          await applyCost(
            sess,
            jobId,
            String(p.description ?? "Cost"),
            Number(p.amountCents ?? 0),
            kind === "labor" || kind === "other" ? kind : "material",
          );
        } else if (cap.kind === "status_change") {
          const next = String(p.status ?? "") as JobStatus;
          if (!(JOB_STATUSES as readonly string[]).includes(next)) {
            throw new Error("Unknown status in capture.");
          }
          const baseStatus = typeof p.baseStatus === "string" ? p.baseStatus : null;
          if (baseStatus && baseStatus !== job.status) {
            // The job moved on the server after this was queued: the
            // capture's intent is ambiguous. Conflict, don't apply.
            throw new SyncConflictError(
              `The job has moved on since this change was queued (it was "${baseStatus}", now "${job.status}").`,
              { status: next, baseStatus },
              { status: job.status, archived: job.archived_at != null },
            );
          }
          try {
            await applyStatusTransition(sess, jobId, next);
          } catch (e) {
            if (e instanceof SyncConflictError) throw e;
            // Illegal transition now: conflict, not a silent fail.
            throw new SyncConflictError(
              e instanceof Error ? e.message : "That status move is no longer possible.",
              { status: next, baseStatus },
              { status: job.status, archived: job.archived_at != null },
            );
          }
        } else if (cap.kind === "photo") {
          const kind = String(p.photoKind ?? "site");
          await applyPhoto(
            sess,
            jobId,
            kind === "before" || kind === "after" || kind === "receipt" ? kind : "site",
            String(p.caption ?? ""),
            String(p.dataBase64 ?? ""),
            String(p.mimeType ?? "image/jpeg"),
          );
        }
      }
      await admin
        .from("sync_outbox")
        .update({ status: "applied", applied_at: new Date().toISOString(), error: null })
        .eq("id", outboxId);
      results.push({ clientId: cap.clientId, status: "applied", error: null });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Sync failed.";
      await admin
        .from("sync_outbox")
        .update({ status: "failed", error: msg })
        .eq("id", outboxId);
      if (e instanceof SyncConflictError) {
        // Write the conflict row (once per open conflict for this capture).
        const jobId = await resolveConflictJobId(sess, cap.payload);
        const { data: open } = await admin
          .from("sync_conflicts")
          .select("id")
          .eq("workspace_id", sess.wsId)
          .eq("outbox_id", outboxId)
          .eq("state", "open")
          .maybeSingle();
        if (!open && jobId != null) {
          await admin.from("sync_conflicts").insert({
            workspace_id: sess.wsId,
            job_id: jobId,
            outbox_id: outboxId,
            kind: "status_change",
            field_payload: e.fieldPayload,
            server_value: e.serverValue,
            state: "open",
          });
        }
      }
      results.push({ clientId: cap.clientId, status: "failed", error: msg });
    }
  }
  return { results };
}

/** Carries the field/server values for a sync conflict. */
class SyncConflictError extends Error {
  fieldPayload: Record<string, unknown>;
  serverValue: Record<string, unknown>;
  constructor(
    message: string,
    fieldPayload: Record<string, unknown>,
    serverValue: Record<string, unknown>,
  ) {
    super(message);
    this.fieldPayload = fieldPayload;
    this.serverValue = serverValue;
  }
}

async function resolveConflictJobId(
  sess: Sess,
  payload: Record<string, unknown>,
): Promise<number | null> {
  const jobId = Number(payload.jobId);
  if (Number.isFinite(jobId) && jobId > 0) return jobId;
  const jobRef = String(payload.jobClientRef ?? "");
  if (!jobRef) return null;
  const { data } = await adminDb()
    .from("sync_refs")
    .select("entity_id")
    .eq("workspace_id", sess.wsId)
    .eq("client_ref", jobRef)
    .eq("entity", "job")
    .maybeSingle();
  return (data as { entity_id?: number } | null)?.entity_id ?? null;
}

/** Sync-outbox counts (latest 200 rows) and the most recent 30 captures. */
export async function getSyncStatus() {
  const sess = await requireSess();
  const { data: rows, error } = await adminDb()
    .from("sync_outbox")
    .select("*")
    .eq("workspace_id", sess.wsId)
    .order("id", { ascending: false })
    .limit(200);
  if (error) throw dbError("Loading sync status", error);
  const list = (rows ?? []) as { id: number; kind: SyncKind; status: string; error: string | null; created_at: string }[];
  return {
    pending: list.filter((r) => r.status === "pending").length,
    applied: list.filter((r) => r.status === "applied").length,
    failed: list.filter((r) => r.status === "failed").length,
    recent: list.slice(0, 30).map((r) => ({
      id: r.id,
      kind: r.kind,
      status: r.status as "pending" | "applied" | "failed",
      error: r.error,
      createdAt:
        typeof r.created_at === "string" ? r.created_at : new Date(r.created_at).toISOString(),
    })),
  };
}

/** Open sync conflicts for the Setup sync screen. Any role. */
export async function listSyncConflicts() {
  const sess = await requireSess();
  const { data, error } = await adminDb()
    .from("sync_conflicts")
    .select("*")
    .eq("workspace_id", sess.wsId)
    .eq("state", "open")
    .order("id", { ascending: false });
  if (error) throw dbError("Loading sync conflicts", error);
  return {
    conflicts: ((data ?? []) as {
      id: number;
      job_id: number;
      outbox_id: number | null;
      kind: "status_change" | "job_edit";
      field_payload: Record<string, unknown> | string;
      server_value: Record<string, unknown> | string;
      created_at: string;
    }[]).map((c) => ({
      id: c.id,
      jobId: c.job_id,
      outboxId: c.outbox_id,
      kind: c.kind,
      fieldPayload:
        typeof c.field_payload === "string"
          ? (JSON.parse(c.field_payload) as Record<string, unknown>)
          : c.field_payload,
      serverValue:
        typeof c.server_value === "string"
          ? (JSON.parse(c.server_value) as Record<string, unknown>)
          : c.server_value,
      createdAt:
        typeof c.created_at === "string" ? c.created_at : new Date(c.created_at).toISOString(),
    })),
  };
}

const resolveSyncConflictRequest = z.object({
  conflictId: z.number().int(),
  resolution: z.enum(["kept_office", "applied_field"]),
});

/**
 * Resolves an open sync conflict. Office only.
 * - kept_office: discards the field change; the outbox row stays
 *   `failed` with the resolution noted.
 * - applied_field: applies the field change through the normal state
 *   machine (logging a job event with the resolver's name) and marks
 *   the outbox row `applied`.
 */
export async function resolveSyncConflict(input: z.infer<typeof resolveSyncConflictRequest>) {
  const args = resolveSyncConflictRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const admin = adminDb();
  const { data: row, error } = await admin
    .from("sync_conflicts")
    .select("*")
    .eq("id", args.conflictId)
    .eq("workspace_id", sess.wsId)
    .maybeSingle();
  if (error) throw dbError("Loading the sync conflict", error);
  if (!row) throw new Error("That sync conflict is gone.");
  const conflict = row as {
    id: number;
    job_id: number;
    outbox_id: number | null;
    kind: "status_change" | "job_edit";
    field_payload: Record<string, unknown> | string;
    state: string;
  };
  if (conflict.state !== "open") {
    throw new Error("That sync conflict was already resolved.");
  }
  const fieldPayload =
    typeof conflict.field_payload === "string"
      ? (JSON.parse(conflict.field_payload) as Record<string, unknown>)
      : conflict.field_payload;
  if (args.resolution === "applied_field") {
    if (conflict.kind !== "status_change") {
      throw new Error("Only status changes can be applied from a conflict right now.");
    }
    const next = String(fieldPayload.status ?? "") as JobStatus;
    await applyStatusTransition(sess, conflict.job_id, next);
    if (conflict.outbox_id != null) {
      await admin
        .from("sync_outbox")
        .update({ status: "applied", applied_at: new Date().toISOString(), error: null })
        .eq("id", conflict.outbox_id);
    }
  } else {
    if (conflict.outbox_id != null) {
      await admin
        .from("sync_outbox")
        .update({ error: "Resolved: kept the office version." })
        .eq("id", conflict.outbox_id);
    }
  }
  const { error: updErr } = await admin
    .from("sync_conflicts")
    .update({
      state: "resolved",
      resolved_by: sess.accountId,
      resolution: args.resolution,
      resolved_at: new Date().toISOString(),
    })
    .eq("id", conflict.id);
  if (updErr) throw dbError("Resolving the sync conflict", updErr);
  // No extra job event: `applied_field` already logged `stage_changed`
  // through the state machine, and `kept_office` changed nothing. The
  // resolution itself is recorded on the sync_conflicts row.
  return { ok: true as const };
}

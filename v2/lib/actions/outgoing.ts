// Draft-and-approve outgoing work (Rob-approved MyCo verdict,
// Jan 2, 2027): customer approve/sign link, email follow-ups, and
// voice-to-draft invoice. Office/Solo only for every money action;
// field seats never create or send money documents. Nothing sends
// without an explicit office tap on an approval card. Deposit is
// manual-pay instructions only — FieldNDesk does not collect or
// verify deposit money until contractor Stripe exists.

"use server";

import { createHash, randomBytes } from "crypto";
import { z } from "zod";
import {
  adminDb,
  applyStatusTransition,
  db,
  dbError,
  freezeDocument,
  getCustomerRow,
  getJobRow,
  jobTotals,
  logEvent,
  nextDocumentNumber,
} from "@/lib/db/helpers";
import { requireOffice, requireSess } from "@/lib/db/session";
import { dollars } from "@/lib/money";
import { appOrigin, sendCustomerEmail } from "@/lib/customer-email";
import {
  FOLLOWUP_SUPPRESS_DAYS,
  followupWording,
  isStale,
} from "@/lib/outgoing-core";
import { clientIp, takeRateLimit } from "@/lib/rate-limit";
import { createInvoice } from "@/lib/actions/money";
import type { SnapshotLine } from "@/lib/db/types";

function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

function estimateHash(number: string, lines: SnapshotLine[], totalCents: number): string {
  return sha256(JSON.stringify({ number, lines, totalCents }));
}

interface ApprovalRow {
  id: number;
  workspace_id: number;
  job_id: number;
  document_id: number;
  token_hash: string;
  estimate_hash: string;
  total_cents: number;
  deposit_cents: number;
  status: "pending" | "signed" | "revoked";
  expires_at: string;
  sent_to: string;
  signed_name: string | null;
  signed_at: string | null;
  created_at: string;
}

// --- 1) Customer approve / sign link ------------------------------------

const createApprovalRequest = z.object({
  jobId: z.number().int(),
  depositCents: z.number().int().min(0).max(100_000_000),
  expiryDays: z.number().int().min(1).max(90),
});

/**
 * Office taps Send on the approval card: freeze the estimate, mint a
 * long random token (only its hash is stored), email the link when
 * the customer has an email, otherwise return copyable text. A lead
 * moves to quoted. Deposit wording is honest: requested amount +
 * pay the business directly; nothing is collected here.
 */
export async function createApprovalLink(input: z.infer<typeof createApprovalRequest>) {
  const args = createApprovalRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const job = await getJobRow(sess, args.jobId);
  const cust = await getCustomerRow(sess, job.customer_id);
  const totals = await jobTotals(sess, args.jobId);
  if (totals.quoteCents <= 0) {
    throw new Error("Add at least one approved line item with a price first.");
  }
  if (args.depositCents > totals.quoteCents) {
    throw new Error("The deposit can't be more than the estimate total.");
  }
  const number = await nextDocumentNumber(sess, "estimate");
  const frozen = await freezeDocument(sess, {
    jobId: args.jobId,
    invoiceId: null,
    kind: "estimate",
    number,
  });
  const { data: doc } = await adminDb()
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

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + args.expiryDays * 86_400_000);
  const { data: inserted, error } = await adminDb()
    .from("approval_links")
    .insert({
      workspace_id: sess.wsId,
      job_id: args.jobId,
      document_id: frozen.documentId,
      token_hash: sha256(token),
      estimate_hash: estimateHash(number, lines, frozen.totalCents),
      total_cents: frozen.totalCents,
      deposit_cents: args.depositCents,
      status: "pending",
      expires_at: expiresAt.toISOString(),
      sent_to: cust?.email ?? "",
      created_by_name: sess.actorName,
    })
    .select("id")
    .single();
  if (error) throw dbError("Creating the approval link", error);

  if (job.status === "lead") {
    await applyStatusTransition(sess, args.jobId, "quoted").catch(() => undefined);
  }
  await logEvent(
    sess,
    args.jobId,
    "estimate_issued",
    `Estimate ${number} sent for customer approval: ${dollars(frozen.totalCents)}${args.depositCents > 0 ? `, deposit requested ${dollars(args.depositCents)}` : ""}`,
  );

  const biz = sess.workspace.business_name?.trim() || "Your contractor";
  const url = `${appOrigin()}/approve/${token}`;
  const first = (cust?.name ?? "").split(" ")[0] || "there";
  const body = [
    `Hi ${first}, this is ${biz}. Your estimate ${number} for "${job.title}" is ready: ${dollars(frozen.totalCents)}.`,
    "",
    `Review and approve it here: ${url}`,
    "",
    args.depositCents > 0
      ? `A deposit of ${dollars(args.depositCents)} is requested to hold your spot. Please pay ${biz} directly by cash, check, or the payment app you discussed — this link approves the estimate, it does not take payment.`
      : "The link shows the full estimate and lets you approve it with your name.",
    "",
    `This link expires ${expiresAt.toISOString().slice(0, 10)}. Reply here with any questions.`,
    "",
    `Thanks,\n${biz}`,
  ].join("\n");

  let emailed = false;
  if (cust?.email) {
    const r = await sendCustomerEmail({
      to: cust.email,
      subject: `Your estimate ${number} from ${biz} — review and approve`,
      text: body,
      businessName: biz,
    });
    emailed = r.sent;
  }
  return {
    linkId: (inserted as { id: number }).id,
    number,
    totalCents: frozen.totalCents,
    depositCents: args.depositCents,
    url,
    emailed,
    copyText: body,
    expiresAt: expiresAt.toISOString(),
  };
}

const jobIdRequest = z.object({ jobId: z.number().int() });

/** Office view of a job's approval links (signed state included). */
export async function listApprovalLinks(input: z.infer<typeof jobIdRequest>) {
  const args = jobIdRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  await getJobRow(sess, args.jobId);
  const { data, error } = await adminDb()
    .from("approval_links")
    .select("id,status,total_cents,deposit_cents,expires_at,sent_to,signed_name,signed_at,created_at")
    .eq("workspace_id", sess.wsId)
    .eq("job_id", args.jobId)
    .order("id", { ascending: false })
    .limit(10);
  if (error) throw dbError("Loading approval links", error);
  return ((data ?? []) as ApprovalRow[]).map((r) => ({
    id: r.id,
    status: r.status,
    totalCents: Number(r.total_cents),
    depositCents: Number(r.deposit_cents),
    expiresAt: r.expires_at,
    sentTo: r.sent_to,
    signedName: r.signed_name,
    signedAt: r.signed_at,
    createdAt: r.created_at,
    expired: r.status === "pending" && new Date(r.expires_at).getTime() < Date.now(),
  }));
}

const revokeRequest = z.object({ linkId: z.number().int() });

/** Atomic pending -> revoked; a signed link cannot be revoked. */
export async function revokeApprovalLink(input: z.infer<typeof revokeRequest>) {
  const args = revokeRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const { data, error } = await adminDb()
    .from("approval_links")
    .update({ status: "revoked" })
    .eq("id", args.linkId)
    .eq("workspace_id", sess.wsId)
    .eq("status", "pending")
    .select("id,job_id");
  if (error) throw dbError("Revoking the link", error);
  if (!data || data.length === 0) {
    throw new Error("That link is already signed or revoked.");
  }
  await logEvent(sess, (data[0] as { job_id: number }).job_id, "estimate_issued", "Approval link revoked");
  return { ok: true as const };
}

async function loadApprovalByToken(token: string) {
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(token)) return null;
  const { data } = await adminDb()
    .from("approval_links")
    .select("*")
    .eq("token_hash", sha256(token))
    .maybeSingle();
  return (data as ApprovalRow | null) ?? null;
}

/**
 * Public page data. Exact hash match, service client server-side,
 * minimal allowlist: business name, job title, frozen lines/total,
 * deposit requested, expiry, status. Never costs or internal notes.
 */
export async function getApprovalByToken(token: string) {
  const link = await loadApprovalByToken(token);
  if (!link) return null;
  const admin = adminDb();
  const [{ data: doc }, { data: job }, { data: ws }] = await Promise.all([
    admin.from("documents").select("number,lines_json,total_cents").eq("id", link.document_id).maybeSingle(),
    admin.from("jobs").select("title,customer_id").eq("id", link.job_id).maybeSingle(),
    admin.from("workspaces").select("business_name").eq("id", link.workspace_id).maybeSingle(),
  ]);
  if (!doc || !job) return null;
  const custId = (job as { customer_id: number }).customer_id;
  const { data: cust } = await admin
    .from("customers")
    .select("name")
    .eq("id", custId)
    .maybeSingle();
  const raw = (doc as { lines_json?: unknown }).lines_json;
  const lines: SnapshotLine[] = Array.isArray(raw)
    ? (raw as SnapshotLine[])
    : typeof raw === "string"
      ? (JSON.parse(raw) as SnapshotLine[])
      : [];
  const expired = link.status === "pending" && new Date(link.expires_at).getTime() < Date.now();
  return {
    businessName: (ws as { business_name?: string } | null)?.business_name ?? "Your contractor",
    jobTitle: (job as { title: string }).title,
    customerName: (cust as { name?: string } | null)?.name ?? "",
    number: (doc as { number: string }).number,
    lines: lines.map((l) => ({
      description: l.description,
      qty: Number(l.qty),
      unitPriceCents: l.unit_price_cents,
      kind: l.kind,
    })),
    totalCents: Number(link.total_cents),
    depositCents: Number(link.deposit_cents),
    status: expired ? ("expired" as const) : link.status,
    expiresAt: link.expires_at,
    signedName: link.signed_name,
    signedAt: link.signed_at,
  };
}

const signRequest = z.object({
  token: z.string().min(20).max(128),
  name: z.string().trim().min(2).max(120),
  consent: z.literal(true),
});

/**
 * Customer signs: typed name + explicit consent. Atomic conditional
 * update (pending + unexpired) so a link signs exactly once.
 * Records name, timestamp, IP, and verifies the estimate hash.
 */
export async function signApproval(input: z.infer<typeof signRequest>) {
  const args = signRequest.parse(input);
  const blocked = await takeRateLimit("approval_sign", sha256(args.token));
  if (blocked) return { ok: false as const, error: blocked };
  const link = await loadApprovalByToken(args.token);
  if (!link) return { ok: false as const, error: "This link isn't valid. Ask the business to send a new one." };
  if (link.status === "signed") return { ok: false as const, error: "This estimate was already approved." };
  if (link.status === "revoked") return { ok: false as const, error: "This link was turned off. Ask the business to send a new one." };
  if (new Date(link.expires_at).getTime() < Date.now()) {
    return { ok: false as const, error: "This link expired. Ask the business to send a new one." };
  }
  const { data: doc } = await adminDb()
    .from("documents")
    .select("number,lines_json,total_cents")
    .eq("id", link.document_id)
    .maybeSingle();
  if (!doc) return { ok: false as const, error: "This estimate couldn't be loaded." };
  const raw = (doc as { lines_json?: unknown }).lines_json;
  const lines: SnapshotLine[] = Array.isArray(raw)
    ? (raw as SnapshotLine[])
    : typeof raw === "string"
      ? (JSON.parse(raw) as SnapshotLine[])
      : [];
  const hash = estimateHash(
    (doc as { number: string }).number,
    lines,
    Number((doc as { total_cents: number }).total_cents),
  );
  if (hash !== link.estimate_hash) {
    return { ok: false as const, error: "This estimate changed since the link was sent. Ask the business for a fresh link." };
  }
  const ip = await clientIp();
  const nowIso = new Date().toISOString();
  const { data: updated, error } = await adminDb()
    .from("approval_links")
    .update({
      status: "signed",
      signed_name: args.name,
      signed_at: nowIso,
      signed_ip: ip,
    })
    .eq("id", link.id)
    .eq("status", "pending")
    .gt("expires_at", nowIso)
    .select("id");
  if (error) throw dbError("Recording your approval", error);
  if (!updated || updated.length === 0) {
    return { ok: false as const, error: "This estimate was already approved, or the link just expired." };
  }
  await adminDb().from("job_events").insert({
    workspace_id: link.workspace_id,
    job_id: link.job_id,
    account_id: null,
    actor_name: args.name,
    type: "estimate_issued",
    detail: `Customer approved estimate ${(doc as { number: string }).number} (${dollars(Number(link.total_cents))}) — signed "${args.name}"${Number(link.deposit_cents) > 0 ? `, deposit requested ${dollars(Number(link.deposit_cents))} (paid to the business directly, not collected here)` : ""}`,
  });
  return { ok: true as const, signedAt: nowIso };
}

// --- 2) Email follow-ups --------------------------------------------------

export interface FollowupItem {
  kind: "quote" | "invoice";
  refId: number;
  jobId: number;
  jobTitle: string;
  customerName: string;
  customerEmail: string;
  docNumber: string;
  amountCents: number;
  ageDays: number;
  subject: string;
  body: string;
}

/**
 * Suggested follow-ups: stale unsigned quotes and unpaid invoices.
 * Surfacing only — sending always takes an office tap on the card.
 * Suppressed for 7 days after a follow-up goes out.
 */
export async function listFollowups(): Promise<FollowupItem[]> {
  const sess = await requireSess();
  requireOffice(sess);
  const admin = adminDb();
  const now = Date.now();
  const biz = sess.workspace.business_name?.trim() || "us";
  const [{ data: jobs }, { data: docs }, { data: links }, { data: invs }, { data: pays }, { data: sends }, { data: custs }] =
    await Promise.all([
      admin.from("jobs").select("id,title,status,customer_id,archived_at").eq("workspace_id", sess.wsId).in("status", ["lead", "quoted", "done", "invoiced"]).is("archived_at", null).limit(500),
      admin.from("documents").select("id,job_id,number,total_cents,created_at").eq("workspace_id", sess.wsId).eq("kind", "estimate").order("id", { ascending: false }).limit(500),
      admin.from("approval_links").select("job_id,status").eq("workspace_id", sess.wsId).limit(500),
      admin.from("invoices").select("id,job_id,number,total_cents,status,issued_date,due_date,created_at").eq("workspace_id", sess.wsId).in("status", ["sent", "overdue"]).limit(500),
      admin.from("payments").select("invoice_id,amount_cents").eq("workspace_id", sess.wsId).limit(2000),
      admin.from("followup_sends").select("kind,ref_id,created_at").eq("workspace_id", sess.wsId).order("id", { ascending: false }).limit(500),
      admin.from("customers").select("id,name,email").eq("workspace_id", sess.wsId).limit(1000),
    ]);
  const jobRows = (jobs ?? []) as { id: number; title: string; status: string; customer_id: number }[];
  const jobById = new Map(jobRows.map((j) => [j.id, j]));
  const custById = new Map(
    ((custs ?? []) as { id: number; name: string; email: string }[]).map((c) => [c.id, c]),
  );
  const signedJobs = new Set(
    ((links ?? []) as { job_id: number; status: string }[])
      .filter((l) => l.status === "signed")
      .map((l) => l.job_id),
  );
  const suppressed = new Set(
    ((sends ?? []) as { kind: string; ref_id: number; created_at: string }[])
      .filter((s) => now - new Date(s.created_at).getTime() < FOLLOWUP_SUPPRESS_DAYS * 86_400_000)
      .map((s) => `${s.kind}:${s.ref_id}`),
  );
  const items: FollowupItem[] = [];

  const latestDocByJob = new Map<number, { id: number; number: string; total_cents: number; created_at: string }>();
  for (const d of (docs ?? []) as { id: number; job_id: number; number: string; total_cents: number; created_at: string }[]) {
    if (!latestDocByJob.has(d.job_id)) latestDocByJob.set(d.job_id, d);
  }
  for (const [jobId, doc] of latestDocByJob) {
    const job = jobById.get(jobId);
    if (!job || !["lead", "quoted"].includes(job.status)) continue;
    if (signedJobs.has(jobId) || suppressed.has(`quote:${doc.id}`)) continue;
    if (!isStale(doc.created_at, now)) continue;
    const cust = custById.get(job.customer_id);
    const wording = followupWording({
      kind: "quote",
      firstName: (cust?.name ?? "").split(" ")[0] ?? "",
      businessName: biz,
      jobTitle: job.title,
      amountText: dollars(Number(doc.total_cents)),
      docNumber: doc.number,
    });
    items.push({
      kind: "quote",
      refId: doc.id,
      jobId,
      jobTitle: job.title,
      customerName: cust?.name ?? "Unknown",
      customerEmail: cust?.email ?? "",
      docNumber: doc.number,
      amountCents: Number(doc.total_cents),
      ageDays: Math.floor((now - new Date(doc.created_at).getTime()) / 86_400_000),
      ...wording,
    });
  }

  const paidByInvoice = new Map<number, number>();
  for (const p of (pays ?? []) as { invoice_id: number; amount_cents: number }[]) {
    paidByInvoice.set(p.invoice_id, (paidByInvoice.get(p.invoice_id) ?? 0) + p.amount_cents);
  }
  for (const inv of (invs ?? []) as { id: number; job_id: number; number: string; total_cents: number; issued_date: string | null; due_date: string | null; created_at: string }[]) {
    const job = jobById.get(inv.job_id);
    if (!job || suppressed.has(`invoice:${inv.id}`)) continue;
    const balance = Number(inv.total_cents) - (paidByInvoice.get(inv.id) ?? 0);
    if (balance <= 0) continue;
    const issuedIso = inv.issued_date ? `${inv.issued_date}T12:00:00Z` : inv.created_at;
    const pastDue = inv.due_date ? new Date(`${inv.due_date}T23:59:59Z`).getTime() < now : false;
    if (!pastDue && !isStale(issuedIso, now)) continue;
    const cust = custById.get(job.customer_id);
    const wording = followupWording({
      kind: "invoice",
      firstName: (cust?.name ?? "").split(" ")[0] ?? "",
      businessName: biz,
      jobTitle: job.title,
      amountText: dollars(balance),
      docNumber: inv.number,
    });
    items.push({
      kind: "invoice",
      refId: inv.id,
      jobId: inv.job_id,
      jobTitle: job.title,
      customerName: cust?.name ?? "Unknown",
      customerEmail: cust?.email ?? "",
      docNumber: inv.number,
      amountCents: balance,
      ageDays: Math.floor((now - new Date(issuedIso).getTime()) / 86_400_000),
      ...wording,
    });
  }
  return items.sort((a, b) => b.ageDays - a.ageDays).slice(0, 50);
}

const sendFollowupRequest = z.object({
  kind: z.enum(["quote", "invoice"]),
  refId: z.number().int(),
  jobId: z.number().int(),
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(4000),
});

/**
 * Office tapped Send on a follow-up card. Status is rechecked at
 * send time (signed quote / paid invoice = stop). Emails when the
 * customer has an email; otherwise records a copy-channel send and
 * returns the text — never implies a text was sent for them.
 */
export async function sendFollowup(input: z.infer<typeof sendFollowupRequest>) {
  const args = sendFollowupRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const job = await getJobRow(sess, args.jobId);
  const cust = await getCustomerRow(sess, job.customer_id);
  const admin = adminDb();

  if (args.kind === "quote") {
    const { data: signed } = await admin
      .from("approval_links")
      .select("id")
      .eq("workspace_id", sess.wsId)
      .eq("job_id", args.jobId)
      .eq("status", "signed")
      .limit(1);
    if (signed && signed.length > 0) {
      return { ok: false as const, error: "That estimate is already approved — no follow-up needed." };
    }
    if (!["lead", "quoted"].includes(job.status)) {
      return { ok: false as const, error: "That job already moved past the quote stage." };
    }
  } else {
    const { data: inv } = await admin
      .from("invoices")
      .select("id,total_cents,status")
      .eq("id", args.refId)
      .eq("workspace_id", sess.wsId)
      .maybeSingle();
    if (!inv || (inv as { status: string }).status === "paid") {
      return { ok: false as const, error: "That invoice is already paid — no reminder needed." };
    }
    const { data: pays } = await admin
      .from("payments")
      .select("amount_cents")
      .eq("invoice_id", args.refId)
      .eq("workspace_id", sess.wsId);
    const paid = ((pays ?? []) as { amount_cents: number }[]).reduce((s, p) => s + p.amount_cents, 0);
    if (Number((inv as { total_cents: number }).total_cents) - paid <= 0) {
      return { ok: false as const, error: "That invoice is already paid — no reminder needed." };
    }
  }

  const biz = sess.workspace.business_name?.trim() || "Your contractor";
  let channel: "email" | "copy" = "copy";
  if (cust?.email) {
    const r = await sendCustomerEmail({
      to: cust.email,
      subject: args.subject,
      text: args.body,
      businessName: biz,
    });
    if (r.sent) channel = "email";
  }
  const { error } = await admin.from("followup_sends").insert({
    workspace_id: sess.wsId,
    job_id: args.jobId,
    kind: args.kind,
    ref_id: args.refId,
    channel,
    sent_to: cust?.email ?? "",
    sent_by_name: sess.actorName,
  });
  if (error) throw dbError("Recording the follow-up", error);
  await logEvent(
    sess,
    args.jobId,
    "text_sent",
    channel === "email"
      ? `${args.kind === "quote" ? "Estimate" : "Invoice"} follow-up emailed to ${cust?.email}`
      : `${args.kind === "quote" ? "Estimate" : "Invoice"} follow-up copied to send by text`,
  );
  return { ok: true as const, channel, copyText: `${args.subject}\n\n${args.body}` };
}

// --- 3) Voice-to-draft invoice --------------------------------------------

/** Customers + their jobs + average invoice, for the voice picker. */
export async function listVoiceInvoiceTargets() {
  const sess = await requireSess();
  requireOffice(sess);
  const admin = adminDb();
  const [{ data: custs }, { data: jobs }, { data: invs }, { data: items }] = await Promise.all([
    admin.from("customers").select("id,name,email,phone").eq("workspace_id", sess.wsId).order("name").limit(500),
    admin.from("jobs").select("id,title,status,customer_id,archived_at").eq("workspace_id", sess.wsId).is("archived_at", null).order("id", { ascending: false }).limit(500),
    admin.from("invoices").select("job_id,total_cents").eq("workspace_id", sess.wsId).limit(1000),
    admin.from("line_items").select("job_id,qty,unit_price_cents,status").eq("workspace_id", sess.wsId).eq("status", "approved").limit(2000),
  ]);
  const jobRows = (jobs ?? []) as { id: number; title: string; status: string; customer_id: number }[];
  const custOfJob = new Map(jobRows.map((j) => [j.id, j.customer_id]));
  const approvedByJob = new Map<number, number>();
  for (const i of (items ?? []) as { job_id: number; qty: number; unit_price_cents: number }[]) {
    approvedByJob.set(i.job_id, (approvedByJob.get(i.job_id) ?? 0) + Math.round(Number(i.qty) * i.unit_price_cents));
  }
  const invByCustomer = new Map<number, number[]>();
  for (const inv of (invs ?? []) as { job_id: number; total_cents: number }[]) {
    const cid = custOfJob.get(inv.job_id);
    if (cid == null) continue;
    const arr = invByCustomer.get(cid) ?? [];
    arr.push(Number(inv.total_cents));
    invByCustomer.set(cid, arr);
  }
  return {
    customers: ((custs ?? []) as { id: number; name: string; email: string; phone: string }[]).map((c) => {
      const arr = invByCustomer.get(c.id) ?? [];
      return {
        id: c.id,
        name: c.name,
        email: c.email,
        phone: c.phone,
        averageInvoiceCents: arr.length
          ? Math.round(arr.reduce((s, n) => s + n, 0) / arr.length)
          : null,
        jobs: jobRows
          .filter((j) => j.customer_id === c.id && j.status !== "cancelled")
          .slice(0, 10)
          .map((j) => ({
            id: j.id,
            title: j.title,
            status: j.status,
            approvedTotalCents: approvedByJob.get(j.id) ?? 0,
          })),
      };
    }),
  };
}

const voiceInvoiceRequest = z.object({
  jobId: z.number().int(),
  totalCents: z.number().int().positive().max(100_000_000),
  materialsCents: z.number().int().min(0).max(100_000_000),
  description: z.string().trim().min(1).max(200),
  idempotencyKey: z.string().min(8).max(80),
});

/**
 * Office tapped Send on the voice-invoice card. Safe paths only:
 * job approved total already equals the spoken total -> invoice the
 * estimate lines; job has no approved lines -> add the spoken lines
 * (materials + labeled remainder) then invoice. Anything else is
 * refused so an estimate is never silently altered or double-billed.
 * Idempotency key makes double-tap create exactly one invoice.
 */
export async function createVoiceInvoice(input: z.infer<typeof voiceInvoiceRequest>) {
  const args = voiceInvoiceRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const job = await getJobRow(sess, args.jobId);
  const cust = await getCustomerRow(sess, job.customer_id);
  if (args.materialsCents >= args.totalCents && args.materialsCents > 0) {
    return { ok: false as const, error: "Materials can't be the whole invoice — lower the materials amount or raise the total." };
  }

  const admin = adminDb();
  const { data: keyRow, error: keyErr } = await admin
    .from("voice_invoice_keys")
    .insert({
      workspace_id: sess.wsId,
      idempotency_key: args.idempotencyKey,
      job_id: args.jobId,
    })
    .select("id")
    .single();
  if (keyErr) {
    // Double-tap / retry: return the invoice already created.
    const { data: existing } = await admin
      .from("voice_invoice_keys")
      .select("invoice_id")
      .eq("workspace_id", sess.wsId)
      .eq("idempotency_key", args.idempotencyKey)
      .maybeSingle();
    const invId = (existing as { invoice_id: number | null } | null)?.invoice_id;
    if (invId) {
      const { data: inv } = await admin
        .from("invoices")
        .select("number,total_cents")
        .eq("id", invId)
        .maybeSingle();
      return {
        ok: true as const,
        alreadyCreated: true,
        invoiceId: invId,
        number: (inv as { number?: string } | null)?.number ?? "",
        totalCents: Number((inv as { total_cents?: number } | null)?.total_cents ?? args.totalCents),
        emailed: false,
        copyText: "",
      };
    }
    return { ok: false as const, error: "That invoice is already being created — give it a second and check the job." };
  }
  const keyId = (keyRow as { id: number }).id;
  const releaseKey = async () => {
    await admin.from("voice_invoice_keys").delete().eq("id", keyId);
  };

  try {
    const totals = await jobTotals(sess, args.jobId);
    if (totals.quoteCents > 0 && totals.quoteCents !== args.totalCents) {
      await releaseKey();
      return {
        ok: false as const,
        error: `This job's approved estimate is ${dollars(totals.quoteCents)}, not ${dollars(args.totalCents)}. Invoice from the job page to bill the estimate, or pick a job with no approved lines for a spoken amount. Nothing was created.`,
      };
    }
    if (totals.quoteCents === 0) {
      const client = await db();
      const lines: { description: string; unit_price_cents: number; kind: string }[] = [];
      if (args.materialsCents > 0) {
        lines.push({
          description: `Materials — ${args.description}`,
          unit_price_cents: args.materialsCents,
          kind: "material",
        });
        lines.push({
          description: args.description,
          unit_price_cents: args.totalCents - args.materialsCents,
          kind: "labor",
        });
      } else {
        lines.push({ description: args.description, unit_price_cents: args.totalCents, kind: "other" });
      }
      for (const line of lines) {
        const { error } = await client.from("line_items").insert({
          workspace_id: sess.wsId,
          job_id: args.jobId,
          source: "manual",
          description: line.description,
          qty: 1,
          unit_price_cents: line.unit_price_cents,
          kind: line.kind,
          status: "approved",
        });
        if (error) throw dbError("Adding the invoice lines", error);
      }
      await logEvent(sess, args.jobId, "item_added", `Voice invoice lines added: ${args.description} ${dollars(args.totalCents)}`);
    }

    const created = await createInvoice({ jobId: args.jobId, dueDate: null });
    if (!created.ok) {
      await releaseKey();
      return { ok: false as const, error: created.error };
    }
    await admin
      .from("voice_invoice_keys")
      .update({ invoice_id: created.invoiceId })
      .eq("id", keyId);

    const biz = sess.workspace.business_name?.trim() || "Your contractor";
    const first = (cust?.name ?? "").split(" ")[0] || "there";
    const body = [
      `Hi ${first}, this is ${biz}. Your invoice ${created.number} for "${job.title}" is ${dollars(created.totalCents)}.`,
      "",
      "You can pay us directly by cash, check, or the payment app we discussed. Reply here with any questions.",
      "",
      `Thanks,\n${biz}`,
    ].join("\n");
    let emailed = false;
    if (cust?.email) {
      const r = await sendCustomerEmail({
        to: cust.email,
        subject: `Invoice ${created.number} from ${biz} — ${dollars(created.totalCents)}`,
        text: body,
        businessName: biz,
      });
      emailed = r.sent;
    }
    return {
      ok: true as const,
      alreadyCreated: false,
      invoiceId: created.invoiceId,
      number: created.number,
      totalCents: created.totalCents,
      emailed,
      copyText: body,
    };
  } catch (e) {
    await releaseKey().catch(() => undefined);
    throw e;
  }
}

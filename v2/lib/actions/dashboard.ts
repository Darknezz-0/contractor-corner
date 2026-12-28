// Dashboard action — the standalone port of v2's §4.10 group, extended
// with the Advisor feed (ARCHITECTURE.md §10).
//
// Money board: collected this month (payment rows incl. negative
// refunds, by paid_date month), still owed (every unpaid invoice
// balance — invoices are born "sent", and legacy "draft" rows were
// already frozen/ledgered at creation, so they count too; the unpaid
// list and the still-owed total always agree), profit this month
// (ledger payment_received + cost_recorded +
// refund + adjustment in the month — invoice_issued excluded, so
// issuing an invoice never counts as profit).
//
// Follow-ups (one feed, not a new channel): stale leads (>3 days in
// lead), drafts waiting (grouped per job), overdue invoices — plus
// open Advisor alerts (tagged `advisor: true`) and open sync
// conflicts ("1 sync conflict needs a look"). At most ONE Advisor
// alert highlighted per job per day in the feed; the rest wait quietly
// on the job page. The master off switch hides all Advisor alerts.

"use server";

import {
  adminDb,
  currentMonthPrefix,
  db,
  dbError,
} from "@/lib/db/helpers";
import { requireSess, workspaceFeatures } from "@/lib/db/session";
import { dollars, monthPrefixChicago, monthPrefixOfDate } from "@/lib/money";
import {
  advisorEnabled,
  isSuppressed,
  listOpenAlerts,
  loadBusinessPrefs,
  runOverrunCheck,
} from "@/lib/advisor/checks";
import type { CustomerRow, InvoiceRow, JobRow, LedgerRow, PaymentRow } from "@/lib/db/types";

export async function getDashboard() {
  const sess = await requireSess();
  const client = await db();
  const prefix = currentMonthPrefix();
  // Perf (Dec 27, 2026): was 7 sequential queries + one payments
  // query per invoice + one overrun check per job, all in series.
  // Independent reads now run in one parallel round; invoice paid
  // amounts come from the payments already fetched.
  const [paysRes, ledgerRes, jobsRes, custRes, invRes, draftsRes, conflictsRes] =
    await Promise.all([
      client.from("payments").select("*").eq("workspace_id", sess.wsId),
      adminDb().from("ledger_entries").select("*").eq("workspace_id", sess.wsId).order("id", { ascending: false }).limit(500),
      client.from("jobs").select("*").eq("workspace_id", sess.wsId),
      client.from("customers").select("*").eq("workspace_id", sess.wsId),
      client.from("invoices").select("*").eq("workspace_id", sess.wsId).order("id", { ascending: false }),
      client.from("line_items").select("job_id").eq("workspace_id", sess.wsId).eq("status", "draft"),
      adminDb().from("sync_conflicts").select("id").eq("workspace_id", sess.wsId).eq("state", "open"),
    ]);
  const { data: pays, error: paysErr } = paysRes;
  if (paysErr) throw dbError("Loading payments", paysErr);
  const payRows = (pays ?? []) as PaymentRow[];
  const collectedMonthCents = payRows
    .filter((pay) => monthPrefixOfDate(pay.paid_date) === prefix)
    .reduce((sum, pay) => sum + pay.amount_cents, 0);
  const { data: ledgerRowsData, error: ledgerErr } = ledgerRes;
  if (ledgerErr) throw dbError("Loading the money ledger", ledgerErr);
  const ledgerRows = (ledgerRowsData ?? []) as LedgerRow[];
  const profitMonthCents = ledgerRows
    .filter(
      (l) =>
        monthPrefixChicago(new Date(l.created_at)) === prefix &&
        (l.type === "payment_received" || l.type === "cost_recorded" || l.type === "refund" || l.type === "adjustment"),
    )
    .reduce((sum, l) => sum + l.amount_cents, 0);
  const { data: allJobsData, error: jobsErr } = jobsRes;
  if (jobsErr) throw dbError("Loading jobs", jobsErr);
  const allJobs = (allJobsData ?? []) as JobRow[];
  // Field sees own assigned + unassigned jobs only (Dec 27, 2026);
  // counts and follow-ups must not leak other crew members' jobs.
  const visibleJobs =
    sess.role === "office"
      ? allJobs
      : allJobs.filter(
          (j) =>
            j.assigned_account_id == null ||
            j.assigned_account_id === sess.accountId,
        );
  const activeJobs = visibleJobs.filter((j) => j.archived_at == null);
  const statusCounts: Record<string, number> = {};
  for (const j of activeJobs) statusCounts[j.status] = (statusCounts[j.status] ?? 0) + 1;
  const { data: custs, error: custErr } = custRes;
  if (custErr) throw dbError("Loading customers", custErr);
  const custById = new Map(((custs ?? []) as CustomerRow[]).map((c) => [c.id, c]));
  const jobById = new Map(allJobs.map((j) => [j.id, j]));
  const { data: invs, error: invErr } = invRes;
  if (invErr) throw dbError("Loading invoices", invErr);
  const paidByInvoice = new Map<number, number>();
  for (const pay of payRows) {
    paidByInvoice.set(pay.invoice_id, (paidByInvoice.get(pay.invoice_id) ?? 0) + pay.amount_cents);
  }
  const unpaid = [];
  let outstandingCents = 0;
  for (const inv of (invs ?? []) as InvoiceRow[]) {
    const balance = inv.total_cents - (paidByInvoice.get(inv.id) ?? 0);
    if (balance > 0 && inv.status !== "paid") {
      const job = jobById.get(inv.job_id);
      const cust = job ? custById.get(job.customer_id) : undefined;
      unpaid.push({
        invoiceId: inv.id,
        number: inv.number,
        jobId: inv.job_id,
        jobTitle: job?.title ?? "Job",
        customerName: cust?.name ?? "",
        customerPhone: cust?.phone ?? "",
        balanceCents: balance,
        status: inv.status,
      });
      outstandingCents += balance;
    }
  }

  const followUps: {
    kind: string;
    text: string;
    jobId: number | null;
    advisor?: boolean;
    alertId?: number;
  }[] = [];
  const threeDaysAgo = Date.now() - 3 * 24 * 3600 * 1000;
  for (const j of activeJobs) {
    if (j.status === "lead" && new Date(j.created_at).getTime() < threeDaysAgo) {
      followUps.push({
        kind: "stale_lead",
        text: `Lead "${j.title}" (${custById.get(j.customer_id)?.name ?? ""}) has been sitting ${Math.floor(
          (Date.now() - new Date(j.created_at).getTime()) / 86400000,
        )} days — send the estimate or check in.`,
        jobId: j.id,
      });
    }
  }
  const { data: draftItems, error: draftsErr } = draftsRes;
  if (draftsErr) throw dbError("Loading draft line items", draftsErr);
  const draftsByJob = new Map<number, number>();
  for (const di of (draftItems ?? []) as { job_id: number | null }[]) {
    if (di.job_id == null) continue; // quick-estimate drafts are not job follow-ups
    if (jobById.get(di.job_id)?.archived_at != null) continue;
    draftsByJob.set(di.job_id, (draftsByJob.get(di.job_id) ?? 0) + 1);
  }
  for (const [jobId, count] of draftsByJob) {
    followUps.push({
      kind: "drafts_waiting",
      text: `${count} draft line item${count === 1 ? "" : "s"} from voice notes waiting for approval on "${jobById.get(jobId)?.title ?? "a job"}".`,
      jobId,
    });
  }
  for (const u of unpaid.filter((x) => x.status === "overdue")) {
    followUps.push({
      kind: "overdue_invoice",
      text: `Invoice ${u.number} for ${u.customerName} is overdue — ${dollars(u.balanceCents)} still owed.`,
      jobId: u.jobId,
    });
  }

  // ---- Advisor feed (master switch respected) ----
  const advisorOn = workspaceFeatures(sess.workspace).advisorAlerts && (await advisorEnabled(sess));
  if (advisorOn) {
    const prefs = await loadBusinessPrefs(sess);
    // Overdue invoices are also an Advisor check (on/off switch for the
    // follow-up above): honour a dismissal of the same invoice.
    if (prefs.check_unpaid_invoices) {
      const today = new Date();
      const overdueUnpaid = unpaid.filter((u) => {
        const inv = (invs as InvoiceRow[]).find((i) => i.id === u.invoiceId);
        return inv?.due_date && inv.status === "overdue" && new Date(inv.due_date) < today;
      });
      const suppressedFlags = await Promise.all(
        overdueUnpaid.map((u) => isSuppressed(sess, u.jobId, "unpaid_invoices", null)),
      );
      for (const [idx, u] of overdueUnpaid.entries()) {
        if (suppressedFlags[idx]) continue;
        followUps.push({
          kind: "advisor_unpaid_invoice",
          text: `Invoice ${u.number} for ${u.customerName} is past due — ${dollars(u.balanceCents)} still owed. Worth chasing today?`,
          jobId: u.jobId,
          advisor: true,
        });
      }
    }
    // Open stored alerts (estimate checks, overrun checks), one
    // highlighted per job per day in the feed.
    const openAlerts = await listOpenAlerts(sess);
    const highlighted = new Map<number, string>(); // jobId -> YYYY-MM-DD
    const todayKey = new Date().toISOString().slice(0, 10);
    const severityRank: Record<string, number> = { high: 0, medium: 1, low: 2 };
    const sorted = [...openAlerts].sort(
      (a, b) =>
        (severityRank[a.severity] ?? 9) - (severityRank[b.severity] ?? 9) ||
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    );
    for (const alert of sorted) {
      if (alert.job_id == null) continue;
      const dayKey = `${alert.job_id}:${todayKey}`;
      if (highlighted.has(alert.job_id) && highlighted.get(alert.job_id) === dayKey) {
        continue; // Already highlighted one for this job today.
      }
      highlighted.set(alert.job_id, dayKey);
      followUps.push({
        kind: `advisor_${alert.check_type}`,
        text: alert.message,
        jobId: alert.job_id,
        advisor: true,
        alertId: alert.id,
      });
    }
    // Overrun re-check at dashboard time (cheap, rules-only): a job
    // whose costs passed the quote since the last cost event still
    // surfaces. Best-effort — never blocks the dashboard. It does not
    // consume the monthly Advisor budget (recordUse: false) — see
    // lib/advisor/usage.ts.
    if (prefs.check_cost_overrun) {
      await Promise.all(
        activeJobs.map(async (j) => {
          try {
            await runOverrunCheck(sess, j.id, { recordUse: false });
          } catch {
            // Ignore — the dashboard must still load.
          }
        }),
      );
    }
  }

  // ---- Open sync conflicts surface as a follow-up ----
  const { data: conflicts } = conflictsRes;
  const openConflicts = (conflicts ?? []).length;
  if (openConflicts > 0) {
    followUps.push({
      kind: "sync_conflict",
      text: `${openConflicts} sync conflict${openConflicts === 1 ? "" : "s"} need${openConflicts === 1 ? "s" : ""} a look — a field change clashed with the office version.`,
      jobId: null,
    });
  }

  // Field accounts see the work, never the money: zero the board,
  // drop unpaid invoices and the ledger, and keep only the follow-ups
  // that carry no figures (overdue-invoice and Advisor alerts quote
  // balances/margins, so they stay office-only).
  if (sess.role !== "office" || !workspaceFeatures(sess.workspace).moneyView) {
    return {
      collectedMonthCents: 0,
      outstandingCents: 0,
      profitMonthCents: 0,
      statusCounts,
      unpaid: [] as typeof unpaid,
      followUps: followUps.filter(
        (f) =>
          f.kind === "stale_lead" ||
          f.kind === "drafts_waiting" ||
          f.kind === "sync_conflict",
      ),
      ledger: [] as {
        id: number;
        type: string;
        amountCents: number;
        note: string;
        createdAt: string;
      }[],
    };
  }

  return {
    collectedMonthCents,
    outstandingCents,
    profitMonthCents,
    statusCounts,
    unpaid,
    followUps,
    ledger: ledgerRows.slice(0, 25).map((l) => ({
      id: l.id,
      type: l.type,
      amountCents: l.amount_cents,
      note: l.note,
      createdAt:
        typeof l.created_at === "string" ? l.created_at : new Date(l.created_at).toISOString(),
    })),
  };
}

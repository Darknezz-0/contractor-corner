"use server";

// Admin backend (Rob, Dec 16, 2026): member/business counts, login
// help, subscription/trial status. Gated to ADMIN_EMAILS (comma
// separated env; defaults to Rob's platform addresses). Every action
// is written to admin_audit_log. No impersonation/view-as: login help
// sends the user their own reset/confirmation email, never a link to
// the admin.

import { z } from "zod";
import { getAuthAccount } from "@/lib/db/session";
import { adminDb } from "@/lib/db/helpers";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { logSystemEvent } from "@/lib/system-log";
import { refundLatestSubscriptionPayment } from "@/lib/stripe/subscriptions";
import { featureEnabled } from "@/lib/flags";

const DEFAULT_ADMINS = [
  "fieldndesk@gmail.com",
  "robmayberry1980@gmail.com",
  "robmayberry2020@gmail.com",
];

/** True when the signed-in email is on the platform admin list. */
export async function isPlatformAdmin(): Promise<boolean> {
  try {
    const { userEmail } = await getAuthAccount();
    const allow = (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    const admins = allow.length > 0 ? allow : DEFAULT_ADMINS;
    return Boolean(userEmail && admins.includes(userEmail.toLowerCase()));
  } catch {
    return false;
  }
}

async function requireAdmin(): Promise<string> {
  const { userEmail } = await getAuthAccount();
  const allow = (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  const admins = allow.length > 0 ? allow : DEFAULT_ADMINS;
  if (!userEmail || !admins.includes(userEmail.toLowerCase())) {
    throw new Error("Admin access only.");
  }
  return userEmail;
}

async function audit(adminEmail: string, action: string, target?: string, detail?: string) {
  try {
    await adminDb().from("admin_audit_log").insert({
      admin_email: adminEmail,
      action,
      target: target ?? null,
      detail: detail ?? null,
    });
    await logSystemEvent({ type: "admin_action", message: `Admin ${action}${target ? ` → ${target}` : ""}${detail ? ` (${detail})` : ""}`, actorEmail: adminEmail });
  } catch {
    // Audit is best-effort until migration 0011 is confirmed everywhere.
  }
}

export async function getAdminOverview(page = 0, search = "") {
  const adminEmail = await requireAdmin();
  const db = adminDb();
  const PAGE = 25;
  const now = Date.now();
  const monthPrefix = new Date().toISOString().slice(0, 7);
  let wsQuery = db.from("workspaces").select(
    "id, business_name, trade, business_size, created_at, subscription_status, trial_started_at, trial_ends_at, owner_account_id",
    { count: "exact" },
  ).order("created_at", { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);
  if (search.trim()) wsQuery = wsQuery.ilike("business_name", `%${search.trim()}%`);
  const [workspaces, bizCount, memCount, officeCount, fieldCount, jobCount, monthJobs, trialCount, subCount, trialEndingSoon] =
    await Promise.all([
      wsQuery,
      db.from("workspaces").select("id", { count: "exact", head: true }),
      db.from("memberships").select("id", { count: "exact", head: true }),
      db.from("memberships").select("id", { count: "exact", head: true }).eq("role", "office"),
      db.from("memberships").select("id", { count: "exact", head: true }).eq("role", "field"),
      db.from("jobs").select("id", { count: "exact", head: true }),
      db.from("jobs").select("id", { count: "exact", head: true }).gte("created_at", `${monthPrefix}-01`),
      db.from("workspaces").select("id", { count: "exact", head: true }).gt("trial_ends_at", new Date(now).toISOString()),
      db.from("workspaces").select("id", { count: "exact", head: true }).eq("subscription_status", "active"),
      db.from("workspaces").select("id", { count: "exact", head: true }).gt("trial_ends_at", new Date(now).toISOString()).lt("trial_ends_at", new Date(now + 3 * 86400000).toISOString()),
    ]);
  const ws = (workspaces.data ?? []) as Record<string, unknown>[];
  const ids = ws.map((w) => w.id as number);
  const [memberships, accounts, jobs] = ids.length
    ? await Promise.all([
        db.from("memberships").select("workspace_id, account_id, role").in("workspace_id", ids),
        db.from("accounts").select("id, display_name").in("id", ws.map((w) => w.owner_account_id as string)),
        db.from("jobs").select("workspace_id, created_at").in("workspace_id", ids),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }];
  const mem = (memberships.data ?? []) as { workspace_id: number; account_id: string; role: string }[];
  const acc = new Map(
    ((accounts.data ?? []) as { id: string; display_name: string | null }[]).map((a) => [a.id, a.display_name]),
  );
  const jobRows = (jobs.data ?? []) as { workspace_id: number; created_at: string }[];
  const businesses = ws.map((w) => {
    const members = mem.filter((m) => m.workspace_id === w.id);
    const trialEnds = w.trial_ends_at ? new Date(w.trial_ends_at as string).getTime() : null;
    return {
      id: w.id as number,
      businessName: (w.business_name as string) ?? "",
      trade: (w.trade as string) ?? "",
      size: (w.business_size as string) ?? "",
      createdAt: (w.created_at as string) ?? null,
      ownerName: acc.get(w.owner_account_id as string) ?? "",
      memberCount: members.length,
      officeCount: members.filter((m) => m.role === "office").length,
      fieldCount: members.filter((m) => m.role === "field").length,
      jobsTotal: jobRows.filter((j) => j.workspace_id === w.id).length,
      jobsThisMonth: jobRows.filter(
        (j) => j.workspace_id === w.id && j.created_at.slice(0, 7) === monthPrefix,
      ).length,
      subscriptionStatus: (w.subscription_status as string) ?? null,
      inTrial: trialEnds != null && trialEnds > now,
      trialEndsAt: (w.trial_ends_at as string) ?? null,
    };
  });
  const { data: auditRows } = await db
    .from("admin_audit_log")
    .select("admin_email, action, target, created_at")
    .order("created_at", { ascending: false })
    .limit(50);
  return {
    totals: {
      businesses: bizCount.count ?? 0,
      members: memCount.count ?? 0,
      office: officeCount.count ?? 0,
      field: fieldCount.count ?? 0,
      jobs: jobCount.count ?? 0,
      jobsThisMonth: monthJobs.count ?? 0,
      inTrial: trialCount.count ?? 0,
      subscribed: subCount.count ?? 0,
      trialEndingSoon: trialEndingSoon.count ?? 0,
    },
    businesses,
    page,
    pageSize: PAGE,
    filteredTotal: workspaces.count ?? businesses.length,
    recentAdminActions: (auditRows ?? []) as {
      admin_email: string; action: string; target: string | null; created_at: string;
    }[],
    adminEmail,
  };
}

const loginHelpRequest = z.object({
  email: z.string().email().max(200),
  kind: z.enum(["password_reset", "resend_confirmation"]),
});

/** Sends the user their own login-help email. Never returns a link. */
export async function adminLoginHelp(input: z.infer<typeof loginHelpRequest>) {
  const adminEmail = await requireAdmin();
  const args = loginHelpRequest.parse(input);
  const supabase = await createServerSupabaseClient();
  const origin = process.env.NEXT_PUBLIC_APP_URL ?? "https://fieldndesk.com";
  let error: { message: string } | null = null;
  if (args.kind === "password_reset") {
    ({ error } = await supabase.auth.resetPasswordForEmail(args.email, {
      redirectTo: `${origin}/callback?next=/reset-password`,
    }));
  } else {
    ({ error } = await supabase.auth.resend({
      type: "signup",
      email: args.email,
      options: { emailRedirectTo: `${origin}/callback` },
    }));
  }
  await audit(adminEmail, args.kind, args.email, error ? `error: ${error.message}` : "sent");
  if (error) throw new Error(`Couldn't send: ${error.message}`);
  return { sent: true as const, kind: args.kind, email: args.email };
}


/** Support tickets for the admin Support tab (search + pagination). */
export async function getAdminTickets(page = 0, search = "", status = "open") {
  await requireAdmin();
  const db = adminDb();
  const PAGE = 25;
  let q = db.from("support_tickets")
    .select("id, business_name, requester_name, requester_role, reply_email, message, status, priority, created_at", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(page * PAGE, page * PAGE + PAGE - 1);
  if (status !== "all") q = q.eq("status", status);
  // Sanitize like getSystemLogs: commas/parens would break PostgREST or().
  const term = search.trim().replace(/[%_,()]/g, " ").trim();
  if (term) q = q.or(`business_name.ilike.%${term}%,reply_email.ilike.%${term}%,message.ilike.%${term}%`);
  const { data, count } = await q;
  return { tickets: data ?? [], total: count ?? 0, page, pageSize: PAGE };
}

const ticketUpdate = z.object({
  id: z.number().int().positive(),
  status: z.enum(["open", "waiting", "closed"]),
});

export async function updateAdminTicket(input: z.infer<typeof ticketUpdate>) {
  const adminEmail = await requireAdmin();
  const args = ticketUpdate.parse(input);
  const { error } = await adminDb().from("support_tickets")
    .update({ status: args.status, updated_at: new Date().toISOString() })
    .eq("id", args.id);
  if (error) throw new Error(error.message);
  await audit(adminEmail, "ticket_status", `#${args.id}`, args.status);
  return { ok: true as const };
}

/** System logs for the admin System Logs tab (search/filter/pagination). */
export async function getSystemLogs(page = 0, search = "", eventType = "all") {
  await requireAdmin();
  const db = adminDb();
  const PAGE = 25;
  let q = db.from("system_events")
    .select("id, created_at, level, event_type, message, actor_email, workspace_id, business_name, detail", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(page * PAGE, page * PAGE + PAGE - 1);
  if (eventType !== "all") q = q.eq("event_type", eventType);
  const term = search.trim().replace(/[%_,()]/g, " ").trim();
  if (term) {
    q = q.or(
      `message.ilike.%${term}%,business_name.ilike.%${term}%,actor_email.ilike.%${term}%,event_type.ilike.%${term}%`,
    );
  }
  const { data, count, error } = await q;
  if (error) throw new Error(error.message);
  return {
    events: (data ?? []) as {
      id: number; created_at: string; level: string; event_type: string;
      message: string; actor_email: string | null; workspace_id: number | null;
      business_name: string | null; detail: Record<string, unknown>;
    }[],
    total: count ?? 0, page, pageSize: PAGE,
  };
}

/**
 * Activation funnel (Dec 26, 2026): signup → business → first job →
 * estimate → trial → paid, as aggregate counts only. Table counts are
 * all-time; the system_events counts only cover the period since
 * event logging began, so they are reported separately and labeled.
 * Admin-gated like every other action here; no per-person rows.
 */
export async function getActivationFunnel() {
  await requireAdmin();
  const db = adminDb();
  const DISTINCT_CAP = 20000;
  const distinctWorkspaces = async (table: string) => {
    const { data, error } = await db
      .from(table)
      .select("workspace_id")
      .limit(DISTINCT_CAP);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as { workspace_id: number }[];
    return {
      count: new Set(rows.map((r) => r.workspace_id)).size,
      truncated: rows.length >= DISTINCT_CAP,
    };
  };
  const eventCount = async (type: string) => {
    const { count, error } = await db
      .from("system_events")
      .select("id", { count: "exact", head: true })
      .eq("event_type", type);
    if (error) return null; // logging table may not exist yet everywhere
    return count ?? 0;
  };
  const [signups, businesses, trialStarted, paid, firstJob, estimate, issuedEstimates,
    evSignup, evBusiness, evTrial, evCheckout, evSubscription] = await Promise.all([
    db.from("accounts").select("id", { count: "exact", head: true }),
    db.from("workspaces").select("id", { count: "exact", head: true }),
    db.from("workspaces").select("id", { count: "exact", head: true }).not("trial_started_at", "is", null),
    db.from("workspaces").select("id", { count: "exact", head: true }).eq("subscription_status", "active"),
    distinctWorkspaces("jobs"),
    distinctWorkspaces("line_items"),
    db.from("documents").select("id", { count: "exact", head: true }).eq("kind", "estimate"),
    eventCount("signup"),
    eventCount("business_created"),
    eventCount("trial_started"),
    eventCount("checkout_attempt"),
    eventCount("subscription_event"),
  ]);
  return {
    counts: {
      signups: signups.count ?? 0,
      businesses: businesses.count ?? 0,
      withFirstJob: firstJob.count,
      withEstimate: estimate.count,
      trialStarted: trialStarted.count ?? 0,
      paid: paid.count ?? 0,
    },
    issuedEstimates: issuedEstimates.count ?? 0,
    distinctTruncated: firstJob.truncated || estimate.truncated,
    events: {
      signup: evSignup,
      businessCreated: evBusiness,
      trialStarted: evTrial,
      checkoutAttempt: evCheckout,
      subscriptionEvent: evSubscription,
    },
  };
}

const refundRequest = z.object({
  workspaceId: z.number().int().positive(),
  /** Dollars-and-cents amount for a partial refund; omit for full. */
  amountDollars: z.number().positive().max(100000).optional(),
  reason: z.string().trim().min(1).max(200),
  confirm: z.string().max(20),
});

/**
 * Refund a business's latest paid subscription payment (full or
 * partial). Platform-admin only, deliberate REFUND confirmation,
 * audit-logged + system-logged either way. Test-mode only: the Stripe
 * client refuses live keys, so this cannot move real money until live
 * billing is separately approved. Does not cancel the subscription.
 */
export async function adminRefundSubscription(
  input: z.infer<typeof refundRequest>,
) {
  const adminEmail = await requireAdmin();
  const args = refundRequest.parse(input);
  if (!featureEnabled("admin_refunds")) {
    throw new Error("Refunds are turned off right now (FLAG_ADMIN_REFUNDS).");
  }
  const { data: ws } = await adminDb()
    .from("workspaces")
    .select("business_name")
    .eq("id", args.workspaceId)
    .maybeSingle();
  const businessName =
    (ws as { business_name?: string | null } | null)?.business_name ?? null;
  try {
    const refund = await refundLatestSubscriptionPayment({
      workspaceId: args.workspaceId,
      amountCents:
        args.amountDollars != null
          ? Math.round(args.amountDollars * 100)
          : null,
      reason: args.reason,
      confirm: args.confirm,
    });
    await audit(
      adminEmail,
      "refund_issued",
      businessName ?? `workspace ${args.workspaceId}`,
      `$${(refund.amountCents / 100).toFixed(2)} · ${args.reason}`,
    );
    await logSystemEvent({
      type: "refund_issued",
      level: "warn",
      message: `Admin refund issued: $${(refund.amountCents / 100).toFixed(2)} to ${businessName ?? `workspace ${args.workspaceId}`} (${args.reason})`,
      actorEmail: adminEmail,
      workspaceId: args.workspaceId,
      businessName,
      detail: { refundId: refund.refundId, invoiceId: refund.invoiceId },
    });
    return { ok: true as const, ...refund, businessName };
  } catch (e) {
    await audit(
      adminEmail,
      "refund_failed",
      businessName ?? `workspace ${args.workspaceId}`,
      e instanceof Error ? e.message : "unknown",
    );
    throw e;
  }
}

const grantFreeTimeRequest = z.object({
  workspaceId: z.number().int().positive(),
  days: z.union([z.literal(30), z.literal(60), z.literal(90)]),
});

/**
 * Grant free trial time (Rob, Jan 1, 2027): extend a business's free
 * trial by 30/60/90 days from whichever is later — today or its
 * current trial end — so wasted trial time can be given back and
 * Rob can hand out free time. Admin-only, audit-logged. Does not
 * touch a paid subscription.
 */
export async function adminGrantFreeTime(input: z.infer<typeof grantFreeTimeRequest>) {
  const adminEmail = await requireAdmin();
  const args = grantFreeTimeRequest.parse(input);
  const db = adminDb();
  const { data: ws, error: readError } = await db
    .from("workspaces")
    .select("id, business_name, trial_started_at, trial_ends_at, subscription_status")
    .eq("id", args.workspaceId)
    .single();
  if (readError || !ws) throw new Error("Business not found.");
  if (ws.subscription_status === "active") {
    throw new Error("That business is already subscribed — free time would not change anything.");
  }
  const now = Date.now();
  const currentEnd = ws.trial_ends_at ? new Date(ws.trial_ends_at as string).getTime() : 0;
  const base = Math.max(now, currentEnd);
  const ends = new Date(base + args.days * 86_400_000);
  const { error } = await db
    .from("workspaces")
    .update({
      trial_started_at: ws.trial_started_at ?? new Date(now).toISOString(),
      trial_ends_at: ends.toISOString(),
    })
    .eq("id", args.workspaceId);
  if (error) throw new Error(`Couldn't grant free time: ${error.message}`);
  await audit(
    adminEmail,
    "grant_free_time",
    `${ws.business_name ?? "business"} #${args.workspaceId}`,
    `+${args.days} days, trial now ends ${ends.toISOString().slice(0, 10)}`,
  );
  return { trialEndsAt: ends.toISOString(), days: args.days };
}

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

const DEFAULT_ADMINS = [
  "fieldndesk@gmail.com",
  "robmayberry1980@gmail.com",
  "robmayberry2020@gmail.com",
];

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
  } catch {
    // Audit is best-effort until migration 0011 is confirmed everywhere.
  }
}

export async function getAdminOverview() {
  const adminEmail = await requireAdmin();
  const db = adminDb();
  const [workspaces, memberships, accounts, jobs] = await Promise.all([
    db.from("workspaces").select(
      "id, business_name, trade, business_size, created_at, subscription_status, trial_started_at, trial_ends_at, owner_account_id",
    ).order("created_at", { ascending: false }),
    db.from("memberships").select("workspace_id, account_id, role"),
    db.from("accounts").select("id, display_name"),
    db.from("jobs").select("workspace_id, created_at"),
  ]);
  const ws = (workspaces.data ?? []) as Record<string, unknown>[];
  const mem = (memberships.data ?? []) as { workspace_id: number; account_id: string; role: string }[];
  const acc = new Map(
    ((accounts.data ?? []) as { id: string; display_name: string | null }[]).map((a) => [a.id, a.display_name]),
  );
  const jobRows = (jobs.data ?? []) as { workspace_id: number; created_at: string }[];
  const now = Date.now();
  const monthPrefix = new Date().toISOString().slice(0, 7);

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
    .limit(20);

  return {
    totals: {
      businesses: businesses.length,
      members: mem.length,
      office: mem.filter((m) => m.role === "office").length,
      field: mem.filter((m) => m.role === "field").length,
      jobs: jobRows.length,
      jobsThisMonth: jobRows.filter((j) => j.created_at.slice(0, 7) === monthPrefix).length,
      inTrial: businesses.filter((b) => b.inTrial).length,
      subscribed: businesses.filter((b) => b.subscriptionStatus === "active").length,
    },
    businesses,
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
      redirectTo: `${origin}/callback`,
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

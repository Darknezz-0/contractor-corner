// Session resolution: Supabase Auth user -> accounts row -> membership
// -> workspace. This is the standalone port of v2's `requireSess` /
// `requireOffice` / `getAccount` / `getMembership` helpers.
//
// Replaces v2's platform-verified `ctx.viewer` identity entirely:
// - v2 `accounts.identity_key` ("local:<id>" / "peer:<id>" / ...) is
//   DROPPED. Identity is `auth.users.id` (UUID); `accounts.id` IS that
//   UUID (FK to auth.users, ON DELETE CASCADE).
// - The `local:primary` fallback from v2 MUST NOT survive here: no
//   Supabase Auth user means no session, full stop.
// - Never trust a client-sent user id or role. Every server action and
//   route handler calls `supabase.auth.getUser()` fresh.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  createServerSupabaseClient,
  createServiceSupabaseClient,
} from "@/lib/supabase/server";
import type { AccountRow, MembershipRow, Role, WorkspaceRow } from "./types";
import { resolveFeatures, type WorkspaceFeatures } from "@/lib/features";

export interface Sess {
  wsId: number;
  accountId: string; // Supabase Auth UUID
  actorName: string;
  userEmail?: string | null;
  role: Role;
  isOwner: boolean;
  workspace: WorkspaceRow;
}

/**
 * Verified caller identity. Perf (Dec 27, 2026): getUser() is a
 * network round trip to Supabase Auth on EVERY server action, and a
 * screen fires several actions. getClaims() verifies the JWT
 * signature locally (JWKS cached) when the project uses asymmetric
 * signing keys — same trust, no round trip. Falls back to getUser()
 * if claims are unavailable for any reason.
 */
export async function verifiedUser(
  client: SupabaseClient,
): Promise<{ id: string; email: string | null; userMetadata: Record<string, unknown> } | null> {
  try {
    const { data, error } = await client.auth.getClaims();
    if (!error && data?.claims?.sub) {
      return {
        id: data.claims.sub,
        email: (data.claims.email as string | undefined) ?? null,
        userMetadata: (data.claims.user_metadata as Record<string, unknown> | undefined) ?? {},
      };
    }
  } catch {
    // fall through to getUser
  }
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (error || !user) return null;
  return { id: user.id, email: user.email ?? null, userMetadata: user.user_metadata ?? {} };
}

/** The authed Supabase user + their accounts row (if one exists). */
export async function getAuthAccount(
  supabase?: SupabaseClient,
): Promise<{ userId: string; userEmail: string | null; account: AccountRow | null }> {
  const client = supabase ?? (await createServerSupabaseClient());
  const user = await verifiedUser(client);
  if (!user) {
    throw new Error("Sign in first — your session has expired or was never started.");
  }
  const admin = createServiceSupabaseClient();
  const { data, error: accErr } = await admin
    .from("accounts")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();
  if (accErr) throw new Error(`Could not load your account: ${accErr.message}`);
  return {
    userId: user.id,
    userEmail: user.email ?? null,
    account: (data as AccountRow | null) ?? null,
  };
}

/** The account's single membership (UNIQUE(account_id) guarantees ≤ 1). */
export async function getMembership(
  accountId: string,
): Promise<MembershipRow | null> {
  const admin = createServiceSupabaseClient();
  const { data, error } = await admin
    .from("memberships")
    .select("*")
    .eq("account_id", accountId)
    .maybeSingle();
  if (error) throw new Error(`Could not load your business membership: ${error.message}`);
  return (data as MembershipRow | null) ?? null;
}

export async function getWorkspace(wsId: number): Promise<WorkspaceRow | null> {
  const admin = createServiceSupabaseClient();
  const { data, error } = await admin
    .from("workspaces")
    .select("*")
    .eq("id", wsId)
    .maybeSingle();
  if (error) throw new Error(`Could not load the business: ${error.message}`);
  return (data as WorkspaceRow | null) ?? null;
}

/**
 * Resolves the caller's session or throws a plain-language error the UI
 * can show. Every data action starts here.
 */
export async function requireSess(): Promise<Sess> {
  // Perf: account + membership both key off the auth user id, so
  // fetch them in parallel instead of two sequential round trips.
  const client = await createServerSupabaseClient();
  const user = await verifiedUser(client);
  if (!user) {
    throw new Error("Sign in first — your session has expired or was never started.");
  }
  const admin = createServiceSupabaseClient();
  const [accRes, membership] = await Promise.all([
    admin.from("accounts").select("*").eq("id", user.id).maybeSingle(),
    getMembership(user.id),
  ]);
  if (accRes.error) throw new Error(`Could not load your account: ${accRes.error.message}`);
  const account = (accRes.data as AccountRow | null) ?? null;
  const userEmail = user.email ?? null;
  if (!account) {
    throw new Error("Create your account first — tap through the sign-in steps.");
  }
  if (!membership) {
    throw new Error("Join or create a business first — tap through the setup steps.");
  }
  const workspace = await getWorkspace(membership.workspace_id);
  if (!workspace) throw new Error("That business no longer exists.");
  return {
    wsId: membership.workspace_id,
    accountId: account.id,
    actorName: account.display_name || "A teammate",
    userEmail,
    role: membership.role,
    isOwner: workspace.owner_account_id === account.id,
    workspace,
  };
}

/** Throws unless the caller is office in their business. */
export function requireOffice(sess: Sess): void {
  if (sess.role !== "office") {
    throw new Error(
      "That's an office job — switch to an office account, or ask the office to do it.",
    );
  }
}

/** 6 chars from the v2 alphabet (no ambiguous 0/O/1/I/L). */
export function newInviteCode(): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return code;
}

/**
 * A workspace any signed-in account may claim: unowned, no memberships,
 * and holding real setup (a name/trade) or real records (≥1 job or
 * customer). Standalone adaptation of v2's workspace-1 claim bridge —
 * there is no pre-sign-in data and no hard-coded workspace id here, so
 * the claimable workspace is the oldest one matching the rule (used when
 * a business row was seeded before anyone signed in, e.g. a BTYH import).
 * Returns null when nothing is claimable.
 */
export async function claimableWorkspace(): Promise<WorkspaceRow | null> {
  const admin = createServiceSupabaseClient();
  const { data, error } = await admin
    .from("workspaces")
    .select("*")
    .is("owner_account_id", null)
    .order("id", { ascending: true });
  if (error) throw new Error(`Could not check for a claimable business: ${error.message}`);
  for (const ws of (data ?? []) as WorkspaceRow[]) {
    const { data: mems } = await admin
      .from("memberships")
      .select("id")
      .eq("workspace_id", ws.id)
      .limit(1);
    if (mems && mems.length > 0) continue;
    const hasSetup =
      (ws.business_name ?? "").trim() !== "" || (ws.trade ?? "").trim() !== "";
    const { data: jobs } = await admin
      .from("jobs")
      .select("id")
      .eq("workspace_id", ws.id)
      .limit(1);
    const { data: custs } = await admin
      .from("customers")
      .select("id")
      .eq("workspace_id", ws.id)
      .limit(1);
    if (hasSetup || (jobs && jobs.length > 0) || (custs && custs.length > 0)) {
      return ws;
    }
  }
  return null;
}

/** The free-tier job limit for a workspace (setting, default 4 — locked Dec 16, 2026). */
export function workspaceFreeJobLimit(ws: WorkspaceRow): number {
  const n = ws.free_job_limit;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 4;
}

/** Trial end as a Date, or null when no trial was started. */
export function workspaceTrialEndsAt(ws: WorkspaceRow): Date | null {
  if (!ws.trial_ends_at) return null;
  const d = new Date(ws.trial_ends_at);
  return Number.isFinite(d.getTime()) ? d : null;
}

/** True while the free two-month trial is running. */
export function workspaceInTrial(ws: WorkspaceRow, now = new Date()): boolean {
  const ends = workspaceTrialEndsAt(ws);
  return ends != null && ends.getTime() > now.getTime();
}

/**
 * True with full paid-plan access: an active subscription, or the
 * free two-month trial still running. When the trial ends unpaid the
 * workspace drops back to the free tier automatically.
 */
export function workspaceIsPaid(ws: WorkspaceRow): boolean {
  if (ws.is_paid === true) return true;
  const s = (ws.subscription_status ?? "").toLowerCase();
  if (s === "active" || s === "trialing") return true;
  // Failed payment (Rob, Dec 20, 2026): past_due keeps access until
  // the period already PAID for ends, then drops to free. No grace.
  // Read paid_through, not current_period_end: Stripe advances the
  // current period into the unpaid period on a failed renewal, so
  // period_end would grant up to a year of unpaid annual access.
  // Pre-migration-0017 rows have no paid_through key at all — fall
  // back to period_end for those only.
  if (s === "past_due") {
    const until =
      ws.subscription_paid_through !== undefined
        ? ws.subscription_paid_through
        : ws.subscription_current_period_end;
    if (until && Date.now() < new Date(until).getTime()) return true;
  }
  return workspaceInTrial(ws);
}


/** Resolved feature toggles for a workspace (defaults when unset). */
export function workspaceFeatures(
  ws: WorkspaceRow,
  memberCount?: number,
): WorkspaceFeatures {
  return resolveFeatures(ws.features ?? null, {
    businessSize: ws.business_size ?? null,
    memberCount,
  });
}

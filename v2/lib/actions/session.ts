// Session / onboarding actions — the standalone port of v2's §4.1 group.
// "use server" — these run only on the server, against Supabase.
//
// CHANGES from v2 (ARCHITECTURE.md §2):
// - Identity is Supabase Auth (email + password). `accounts.id` is the
//   Auth UUID; `identity_key` is gone; the `local:primary` fallback is gone.
// - `claimBusiness` no longer means "workspace 1": it claims the oldest
//   unowned workspace holding real setup/records (see session.ts).
// - Two-door onboarding (Dec 15, 2026): creating a business makes the
//   creator owner + OFFICE automatically (solo operators included, no
//   role picker); joining by invite code grants FIELD only. Roles are
//   decided here on the server, never taken from the client — a stray
//   `role` field in a request is ignored.
// - `joinBusiness` grants FIELD only. The role picker at join time is
//   removed: in v2 anyone with the code could grant themselves office
//   and approve their own drafts. An office member promotes the joiner
//   afterwards in Setup (setMemberRole). The request keeps no `role`
//   field; callers passing one get field regardless (documented here so
//   the frontend does not send it).
// - `createAccount` creates/updates the `accounts` row for the authed
//   user. A DB trigger on auth.users may also create it (Worker 2
//   migrations); this action is the lazy path and is idempotent either way.

"use server";

import { z } from "zod";
import {
  createServerSupabaseClient,
  createServiceSupabaseClient,
} from "@/lib/supabase/server";
import {
  claimableWorkspace,
  getAuthAccount,
  getMembership,
  getWorkspace,
  newInviteCode,
} from "@/lib/db/session";
import { dbError } from "@/lib/db/helpers";

const sessionResponse = z.object({
  stage: z.enum(["no_account", "no_business", "ready"]),
  accountName: z.string(),
  suggestedName: z.string(),
  businessName: z.string(),
  role: z.enum(["field", "office"]).nullable(),
  claimableBusinessName: z.string().nullable(),
});

export type SessionResponse = z.infer<typeof sessionResponse>;

/**
 * Where the signed-in user stands: no account yet, account but no
 * business, or ready — plus the business they can claim, if one exists.
 * Read-only. Unauthenticated callers get `no_account`.
 */
export async function getSession(): Promise<SessionResponse> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return {
      stage: "no_account",
      accountName: "",
      suggestedName: "",
      businessName: "",
      role: null,
      claimableBusinessName: null,
    };
  }
  const claimable = await claimableWorkspace().catch(() => null);
  const admin = createServiceSupabaseClient();
  const { data: account } = await admin
    .from("accounts")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();
  if (!account) {
    return {
      stage: "no_account",
      accountName: "",
      suggestedName: (user.user_metadata?.display_name as string) ?? "",
      businessName: "",
      role: null,
      claimableBusinessName: claimable?.business_name ?? null,
    };
  }
  const membership = await getMembership(account.id);
  if (!membership) {
    return {
      stage: "no_business",
      accountName: account.display_name ?? "",
      suggestedName: "",
      businessName: "",
      role: null,
      claimableBusinessName: claimable?.business_name ?? null,
    };
  }
  const ws = await getWorkspace(membership.workspace_id);
  return {
    stage: "ready",
    accountName: account.display_name ?? "",
    suggestedName: "",
    businessName: ws?.business_name ?? "",
    role: membership.role,
    claimableBusinessName: null,
  };
}

const createAccountRequest = z.object({ displayName: z.string().min(1).max(80) });

/**
 * Creates the authed user's accounts row with their display name.
 * Idempotent: an existing row gets its name updated.
 */
export async function createAccount(input: z.infer<typeof createAccountRequest>) {
  const args = createAccountRequest.parse(input);
  const { userId } = await getAuthAccount();
  const admin = createServiceSupabaseClient();
  const { error } = await admin.from("accounts").upsert(
    { id: userId, display_name: args.displayName.trim() },
    { onConflict: "id" },
  );
  if (error) throw dbError("Creating your account", error);
  return { ok: true as const };
}

const createBusinessRequest = z.object({
  businessName: z.string().min(1).max(120),
  trade: z.string().max(80),
});

/**
 * Creates a new business for the authed account and makes them its owner
 * with the OFFICE role — always, whatever the client sends. Rejects
 * accounts that already belong to a business.
 */
export async function createBusiness(input: z.infer<typeof createBusinessRequest>) {
  const args = createBusinessRequest.parse(input);
  const { userId, account } = await getAuthAccount();
  if (!account) throw new Error("Create your account first.");
  const existing = await getMembership(account.id);
  if (existing) throw new Error("Your account already belongs to a business.");
  const admin = createServiceSupabaseClient();
  const { data: inserted, error } = await admin
    .from("workspaces")
    .insert({
      business_name: args.businessName.trim(),
      trade: args.trade.trim(),
      owner_account_id: account.id,
      invite_code: newInviteCode(),
    })
    .select("id")
    .single();
  if (error) throw dbError("Creating the business", error);
  const wsId = (inserted as { id: number }).id;
  const { error: memErr } = await admin.from("memberships").insert({
    account_id: account.id,
    workspace_id: wsId,
    role: "office",
  });
  if (memErr) throw dbError("Joining the business", memErr);
  // Seed the per-workspace document counters (EST-1001 / INV-1001 first).
  await admin
    .from("workspace_counters")
    .insert({ workspace_id: wsId, estimate_seq: 1000, invoice_seq: 1000 })
    .then(() => undefined);
  // Seed default Advisor business preferences (all checks on, balanced).
  await admin
    .from("advisor_business_preferences")
    .insert({ workspace_id: wsId })
    .then(() => undefined);
  return { ok: true as const, workspaceId: wsId };
}

const joinBusinessRequest = z.object({
  inviteCode: z.string().min(1).max(20),
});

/**
 * Joins an existing business using its invite code. Joiners always
 * start as FIELD (see header note); an office member promotes them
 * afterwards. Rejects unknown/empty codes and accounts that already
 * belong to a business.
 */
export async function joinBusiness(input: z.infer<typeof joinBusinessRequest>) {
  const args = joinBusinessRequest.parse(input);
  const { account } = await getAuthAccount();
  if (!account) throw new Error("Create your account first.");
  const existing = await getMembership(account.id);
  if (existing) throw new Error("Your account already belongs to a business.");
  const code = args.inviteCode.trim().toUpperCase();
  if (code === "") {
    throw new Error("That invite code doesn't match any business. Check it with the business owner and try again.");
  }
  const admin = createServiceSupabaseClient();
  const { data: ws, error } = await admin
    .from("workspaces")
    .select("*")
    .eq("invite_code", code)
    .maybeSingle();
  if (error) throw dbError("Checking the invite code", error);
  if (!ws) {
    throw new Error("That invite code doesn't match any business. Check it with the business owner and try again.");
  }
  const { error: memErr } = await admin.from("memberships").insert({
    account_id: account.id,
    workspace_id: (ws as { id: number }).id,
    role: "field",
  });
  if (memErr) throw dbError("Joining the business", memErr);
  return { ok: true as const, businessName: (ws as { business_name: string }).business_name };
}

const claimBusinessRequest = z.object({});

/**
 * Claims an unowned business holding real setup/records for the authed
 * account, making them its owner. Rejects accounts already in a business
 * and the case where nothing is claimable. (Standalone form of v2's
 * workspace-1 claim bridge — no hard-coded id, no pre-sign-in data.)
 */
export async function claimBusiness(input: z.infer<typeof claimBusinessRequest> = {}) {
  claimBusinessRequest.parse(input);
  const { account } = await getAuthAccount();
  if (!account) throw new Error("Create your account first.");
  const existing = await getMembership(account.id);
  if (existing) throw new Error("Your account already belongs to a business.");
  const ws = await claimableWorkspace();
  if (!ws) throw new Error("There's no unclaimed business to take over.");
  const admin = createServiceSupabaseClient();
  const { error } = await admin
    .from("workspaces")
    .update({
      owner_account_id: account.id,
      invite_code: ws.invite_code || newInviteCode(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", ws.id);
  if (error) throw dbError("Claiming the business", error);
  const { error: memErr } = await admin.from("memberships").insert({
    account_id: account.id,
    workspace_id: ws.id,
    role: "office",
  });
  if (memErr) throw dbError("Joining the business", memErr);
  return { ok: true as const };
}

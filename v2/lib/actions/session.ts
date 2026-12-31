// Session / onboarding actions — the standalone port of v2's §4.1 group.
// "use server" — these run only on the server, against Supabase.
//
// CHANGES from v2 (ARCHITECTURE.md §2):
// - Identity is Supabase Auth (email + password). `accounts.id` is the
//   Auth UUID; `identity_key` is gone; the `local:primary` fallback is gone.
// - `claimBusiness` no longer means "workspace 1": it claims the oldest
//   unowned workspace holding real setup/records (see session.ts).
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
  verifiedUser,
} from "@/lib/db/session";
import {
  presetForSize,
  STARTER_BOOK_NAME,
  STARTER_PRICE_BOOKS,
  tradeTemplateFor,
  type BusinessSize,
} from "@/lib/features";
import { logSystemEvent } from "@/lib/system-log";
import { rateLimitBlocked, recordRateHit } from "@/lib/rate-limit";
import { isAdminEmail } from "@/lib/platform-admin";

const sessionResponse = z.object({
  stage: z.enum(["no_account", "no_business", "ready"]),
  accountName: z.string(),
  suggestedName: z.string(),
  businessName: z.string(),
  role: z.enum(["field", "office"]).nullable(),
  claimableBusinessName: z.string().nullable(),
  // Trial-choice gating (Dec 26, 2026): onboarding's final step is
  // offered only to a new business's owner who has not started a
  // trial — existing users are never forced through it.
  isOwner: z.boolean(),
  trialStartedAt: z.string().nullable(),
  subscriptionStatus: z.string().nullable(),
  businessCreatedAt: z.string().nullable(),
});

const noBusinessSession = {
  isOwner: false,
  trialStartedAt: null,
  subscriptionStatus: null,
  businessCreatedAt: null,
} as const;

export type SessionResponse = z.infer<typeof sessionResponse>;

/**
 * Where the signed-in user stands: no account yet, account but no
 * business, or ready — plus the business they can claim, if one exists.
 * Read-only. Unauthenticated callers get `no_account`.
 */
export async function getSession(): Promise<SessionResponse> {
  const supabase = await createServerSupabaseClient();
  const user = await verifiedUser(supabase);
  if (!user) {
    return {
      stage: "no_account",
      accountName: "",
      suggestedName: "",
      businessName: "",
      role: null,
      claimableBusinessName: null,
      ...noBusinessSession,
    };
  }
  // QA Dec 26, 2026: an unowned workspace holding real records must
  // never be offered to a stranger signup. Only platform admins see
  // (or can claim) it — it exists for Rob's own seeded/imported data.
  const claimable = isAdminEmail(user.email)
    ? await claimableWorkspace().catch(() => null)
    : null;
  const admin = createServiceSupabaseClient();
  const [{ data: account }, membership] = await Promise.all([
    admin.from("accounts").select("*").eq("id", user.id).maybeSingle(),
    getMembership(user.id),
  ]);
  if (!account) {
    return {
      stage: "no_account",
      accountName: "",
      suggestedName: (user.userMetadata?.display_name as string) ?? "",
      businessName: "",
      role: null,
      claimableBusinessName: claimable?.business_name ?? null,
      ...noBusinessSession,
    };
  }
  if (!membership) {
    return {
      stage: "no_business",
      accountName: account.display_name ?? "",
      suggestedName: "",
      businessName: "",
      role: null,
      claimableBusinessName: claimable?.business_name ?? null,
      ...noBusinessSession,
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
    isOwner: ws?.owner_account_id === account.id,
    trialStartedAt: ws?.trial_started_at ?? null,
    subscriptionStatus: ws?.subscription_status ?? null,
    businessCreatedAt: ws?.created_at ?? null,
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
  if (error) return { ok: false as const, error: "Couldn't save your name. Please try again." };
  return { ok: true as const };
}

const createBusinessRequest = z.object({
  businessName: z.string().min(1).max(120),
  trade: z.string().max(80),
  role: z.enum(["field", "office"]),
  // Business size shapes the app at creation (feature preset).
  businessSize: z.enum(["solo", "small_team", "company"]).optional(),
  // Service ZIP from the setup wizard — prices the area for
  // suggested lines (advisor prefs, editable in Setup → Advisor).
  serviceZip: z.string().max(10).optional(),
});

/**
 * Creates a new business for the authed account and makes them its owner
 * with the chosen role. Rejects accounts that already belong to a business.
 */
export async function createBusiness(input: z.infer<typeof createBusinessRequest>) {
  const args = createBusinessRequest.parse(input);
  const { userId, userEmail, account } = await getAuthAccount();
  if (!account) return { ok: false as const, error: "Create your account first." };
  const existing = await getMembership(account.id);
  if (existing) return { ok: false as const, alreadyMember: true as const, error: "You're already part of a business — taking you there." };
  const admin = createServiceSupabaseClient();
  const size: BusinessSize = args.businessSize ?? "solo";
  const baseRow = {
    business_name: args.businessName.trim(),
    trade: args.trade.trim(),
    owner_account_id: account.id,
    invite_code: newInviteCode(),
  };
  // Feature preset from business size; retry without the optional
  // columns if migration 0007 has not run yet.
  let inserted: unknown = null;
  let error: { message: string } | null = null;
  {
    const r = await admin
      .from("workspaces")
      .insert({ ...baseRow, business_size: size, features: presetForSize(size) })
      .select("id")
      .single();
    inserted = r.data;
    error = r.error;
    if (error && /features|business_size|column/i.test(error.message)) {
      const retry = await admin.from("workspaces").insert(baseRow).select("id").single();
      inserted = retry.data;
      error = retry.error;
    }
  }
  if (error) return { ok: false as const, error: "Couldn't create the business. Please try again." };
  const wsId = (inserted as { id: number }).id;
  const { error: memErr } = await admin.from("memberships").insert({
    account_id: account.id,
    workspace_id: wsId,
    role: "office", // creator is owner/office, always
  });
  if (memErr) return { ok: false as const, error: "Couldn't join the business. Please try again." };
  // Seed the per-workspace document counters (EST-1001 / INV-1001 first).
  await admin
    .from("workspace_counters")
    .insert({ workspace_id: wsId, estimate_seq: 1000, invoice_seq: 1000 })
    .then(() => undefined);
  // Seed a starter price book for the trade (example prices, editable
  // in Prices) — only when the new business has no price book yet.
  try {
    const { data: existingBooks } = await admin
      .from("price_books")
      .select("id")
      .eq("workspace_id", wsId)
      .limit(1);
    if (!existingBooks || existingBooks.length === 0) {
      const { data: book } = await admin
        .from("price_books")
        .insert({ workspace_id: wsId, version: 1, name: STARTER_BOOK_NAME, is_active: true })
        .select("id")
        .single();
      const bookId = (book as { id: number } | null)?.id;
      if (bookId) {
        for (const item of STARTER_PRICE_BOOKS[tradeTemplateFor(args.trade)]) {
          await admin.from("price_book_items").insert({
            workspace_id: wsId,
            price_book_id: bookId,
            description: item.description,
            unit: item.unit,
            unit_price_cents: item.unitPriceCents,
            kind: item.kind,
          });
        }
      }
    }
  } catch {
    // Starter book is a convenience; never block business creation.
  }
  // Seed default Advisor business preferences (all checks on, balanced).
  await admin
    .from("advisor_business_preferences")
    .insert({ workspace_id: wsId, service_zip: (args.serviceZip ?? "").trim() })
    .then(() => undefined);
  await logSystemEvent({ type: "business_created", message: `Business created (${args.trade.trim() || "trade not set"}, ${size})`, actorEmail: userEmail, workspaceId: wsId, businessName: baseRow.business_name });
  return { ok: true as const, workspaceId: wsId, inviteCode: baseRow.invite_code };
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
  const { account, userEmail } = await getAuthAccount();
  if (!account) return { ok: false as const, error: "Create your account first." };
  const existing = await getMembership(account.id);
  if (existing) return { ok: false as const, alreadyMember: true as const, error: "You're already part of a business — taking you there." };
  const inviteBlocked = await rateLimitBlocked("invite_fail", account.id, { actorEmail: userEmail });
  if (inviteBlocked) return { ok: false as const, error: inviteBlocked };
  const code = args.inviteCode.trim().toUpperCase();
  if (code === "") {
    return { ok: false as const, error: "That invite code doesn't match any business. Check it with the business owner and try again." };
  }
  const admin = createServiceSupabaseClient();
  const { data: ws, error } = await admin
    .from("workspaces")
    .select("*")
    .eq("invite_code", code)
    .maybeSingle();
  if (error) return { ok: false as const, error: "Couldn't check that invite code. Please try again." };
  if (!ws) {
    await recordRateHit("invite_fail", account.id);
    return { ok: false as const, error: "That invite code doesn't match any business. Check it with the business owner and try again." };
  }
  if ((ws as { owner_account_id?: string }).owner_account_id === account.id) {
    return { ok: false as const, alreadyMember: true as const, error: "That's your own business's invite code — you're already in. Taking you there." };
  }
  const { error: memErr } = await admin.from("memberships").insert({
    account_id: account.id,
    workspace_id: (ws as { id: number }).id,
    role: "field",
  });
  if (memErr) return { ok: false as const, error: "Couldn't join the business. Please try again." };
  await logSystemEvent({ type: "business_joined", message: "Crew member joined via invite code (field role)", actorEmail: userEmail, workspaceId: (ws as { id: number }).id, businessName: (ws as { business_name: string }).business_name });
  return { ok: true as const, businessName: (ws as { business_name: string }).business_name };
}

const claimBusinessRequest = z.object({ role: z.enum(["field", "office"]) });

/**
 * Claims an unowned business holding real setup/records for the authed
 * account, making them its owner. Rejects accounts already in a business
 * and the case where nothing is claimable. (Standalone form of v2's
 * workspace-1 claim bridge — no hard-coded id, no pre-sign-in data.)
 */
export async function claimBusiness(input: z.infer<typeof claimBusinessRequest>) {
  const args = claimBusinessRequest.parse(input);
  const { account, userEmail } = await getAuthAccount();
  if (!account) return { ok: false as const, error: "Create your account first." };
  // Platform admins only (see getSession note): claiming hands over a
  // whole business's records, so a normal signup can never do it.
  if (!isAdminEmail(userEmail)) {
    return { ok: false as const, error: "There's no unclaimed business to take over." };
  }
  const existing = await getMembership(account.id);
  if (existing) return { ok: false as const, alreadyMember: true as const, error: "You're already part of a business — taking you there." };
  const ws = await claimableWorkspace();
  if (!ws) return { ok: false as const, error: "There's no unclaimed business to take over." };
  const admin = createServiceSupabaseClient();
  const { error } = await admin
    .from("workspaces")
    .update({
      owner_account_id: account.id,
      invite_code: ws.invite_code || newInviteCode(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", ws.id);
  if (error) return { ok: false as const, error: "Couldn't claim the business. Please try again." };
  const { error: memErr } = await admin.from("memberships").insert({
    account_id: account.id,
    workspace_id: ws.id,
    role: "office", // creator is owner/office, always
  });
  if (memErr) return { ok: false as const, error: "Couldn't join the business. Please try again." };
  return { ok: true as const };
}

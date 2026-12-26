// Business / team actions — the standalone port of v2's §4.2 group.
// Office-gated: updateWorkspace, regenerateInviteCode, setMemberRole,
// removeMember (all via requireOffice, as in v2).

"use server";

import { z } from "zod";
import { createServerSupabaseClient, createServiceSupabaseClient } from "@/lib/supabase/server";
import {
  getWorkspace,
  newInviteCode,
  requireOffice,
  requireSess,
  workspaceFeatures,
  workspaceFreeJobLimit,
  workspaceInTrial,
  workspaceIsPaid,
  workspaceTrialEndsAt,
} from "@/lib/db/session";
import {
  isBusinessSize,
  presetForSize,
  sanitizeFeatures,
  type BusinessSize,
} from "@/lib/features";
import { currentMonthPrefix, dbError } from "@/lib/db/helpers";
import { monthPrefixChicago } from "@/lib/money";
import {
  advisorAdapter,
  advisorHumanLabel,
  advisorModelConfigured,
  advisorModelDisplayName,
  advisorModelId,
} from "@/lib/adapters/advisor";
import { PAYMENTS_HUMAN_LABEL, paymentsAdapter } from "@/lib/adapters/payments";
import { SMS_HUMAN_LABEL, smsAdapter } from "@/lib/adapters/sms";
import { STORAGE_HUMAN_LABEL, storageAdapter } from "@/lib/adapters/storage";
import type { AccountRow, MembershipRow } from "@/lib/db/types";

/**
 * The signed-in user's business (name/trade), their account and role,
 * the team, the invite code, provider labels, and this month's
 * free-tier job count.
 *
 * CHANGE from v2: Setup shows HUMAN labels ("By hand", "Drafts only",
 * "Supabase Storage") instead of raw adapter names. The Advisor label is
 * dynamic and honest: it names the configured model, or says rules-only
 * when no server model key is configured. Raw names are still returned in
 * `providerNames` for debugging — the frontend must not display them.
 */
export async function getState() {
  const sess = await requireSess();
  const admin = createServiceSupabaseClient();
  const ws = await getWorkspace(sess.wsId);
  const { data: mems, error: memErr } = await admin
    .from("memberships")
    .select("*")
    .eq("workspace_id", sess.wsId)
    .order("id", { ascending: true });
  if (memErr) throw dbError("Loading the team", memErr);
  const members: {
    id: string;
    name: string;
    role: "field" | "office";
    isYou: boolean;
    isOwner: boolean;
  }[] = [];
  for (const m of (mems ?? []) as MembershipRow[]) {
    const { data: acc } = await admin
      .from("accounts")
      .select("*")
      .eq("id", m.account_id)
      .maybeSingle();
    members.push({
      id: m.account_id,
      name: (acc as AccountRow | null)?.display_name ?? "Teammate",
      role: m.role,
      isYou: m.account_id === sess.accountId,
      isOwner: ws?.owner_account_id === m.account_id,
    });
  }
  const client = await createServerSupabaseClient();
  const { data: jobs, error: jobsErr } = await client
    .from("jobs")
    .select("created_at")
    .eq("workspace_id", sess.wsId);
  if (jobsErr) throw dbError("Counting this month's jobs", jobsErr);
  const prefix = currentMonthPrefix();
  const jobsThisMonth = (jobs ?? []).filter(
    (j) => monthPrefixChicago(new Date(j.created_at as string)) === prefix,
  ).length;
  return {
    businessName: ws?.business_name ?? "",
    trade: ws?.trade ?? "",
    accountName: sess.actorName,
    accountEmail: sess.userEmail ?? "",
    role: sess.role,
    isOwner: sess.isOwner,
    inviteCode: ws?.invite_code ?? "",
    members,
    // Human labels for the UI:
    providers: {
      storage: STORAGE_HUMAN_LABEL,
      payments: PAYMENTS_HUMAN_LABEL,
      sms: SMS_HUMAN_LABEL,
      ai: advisorHumanLabel(),
    },
    advisorModel: {
      configured: advisorModelConfigured(),
      modelId: advisorModelId(),
      displayName: advisorModelDisplayName(),
      label: advisorHumanLabel(),
    },
    // Raw adapter names — debugging only, never display these:
    providerNames: {
      storage: storageAdapter.name,
      payments: paymentsAdapter.name,
      sms: smsAdapter.name,
      ai: advisorAdapter.name,
    },
    jobsThisMonth,
    features: ws ? workspaceFeatures(ws, members.length) : presetForSize("solo"),
    businessSize: (isBusinessSize(ws?.business_size) ? ws.business_size : null) as BusinessSize | null,
    freeJobLimit: ws ? workspaceFreeJobLimit(ws) : 4,
    subscriptionStatus: ws?.subscription_status ?? null,
    isPaid: ws ? workspaceIsPaid(ws) : false,
    inTrial: ws ? workspaceInTrial(ws) : false,
    trialStartedAt: ws?.trial_started_at ?? null,
    trialEndsAt: ws ? (workspaceTrialEndsAt(ws)?.toISOString() ?? null) : null,
  };
}

const updateWorkspaceRequest = z.object({
  businessName: z.string().max(120),
  trade: z.string().max(80),
});

/** Sets the business name and trade shown across the app. Office only. */
export async function updateWorkspace(input: z.infer<typeof updateWorkspaceRequest>) {
  const args = updateWorkspaceRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const admin = createServiceSupabaseClient();
  const { error } = await admin
    .from("workspaces")
    .update({
      business_name: args.businessName.trim(),
      trade: args.trade.trim(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", sess.wsId);
  if (error) throw dbError("Updating the business", error);
  return { ok: true as const };
}

/** Replaces the business invite code; the old code stops working. Office only. */
export async function regenerateInviteCode() {
  const sess = await requireSess();
  requireOffice(sess);
  const code = newInviteCode();
  const admin = createServiceSupabaseClient();
  const { error } = await admin
    .from("workspaces")
    .update({ invite_code: code, updated_at: new Date().toISOString() })
    .eq("id", sess.wsId);
  if (error) throw dbError("Regenerating the invite code", error);
  return { inviteCode: code };
}

const setMemberRoleRequest = z.object({
  accountId: z.string().uuid(),
  role: z.enum(["field", "office"]),
});

/**
 * Changes a team member's role between field and office. Office only;
 * the owner's role can't be changed. No-op (still ok) when the target
 * has no membership row.
 */
export async function setMemberRole(input: z.infer<typeof setMemberRoleRequest>) {
  const args = setMemberRoleRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const ws = await getWorkspace(sess.wsId);
  if (ws?.owner_account_id === args.accountId) {
    throw new Error("The business owner's role can't be changed.");
  }
  const admin = createServiceSupabaseClient();
  const { error } = await admin
    .from("memberships")
    .update({ role: args.role })
    .eq("account_id", args.accountId)
    .eq("workspace_id", sess.wsId);
  if (error) throw dbError("Changing the member's role", error);
  return { ok: true as const };
}

const removeMemberRequest = z.object({ accountId: z.string().uuid() });

/**
 * Removes a team member's access to this business. Office only; cannot
 * remove self or the owner. Deletes the membership row only — the
 * accounts row and their authored history (job_events.actor_name,
 * documents issued_by_name) remain.
 */
export async function removeMember(input: z.infer<typeof removeMemberRequest>) {
  const args = removeMemberRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  if (args.accountId === sess.accountId) {
    throw new Error("You can't remove yourself — ask another office member.");
  }
  const ws = await getWorkspace(sess.wsId);
  if (ws?.owner_account_id === args.accountId) {
    throw new Error("The business owner can't be removed.");
  }
  const admin = createServiceSupabaseClient();
  const { error } = await admin
    .from("memberships")
    .delete()
    .eq("account_id", args.accountId)
    .eq("workspace_id", sess.wsId);
  if (error) throw dbError("Removing the member", error);
  return { ok: true as const };
}


const updateFeaturesRequest = z.object({
  features: z.object({
    team: z.boolean(),
    approvals: z.boolean(),
    scheduling: z.boolean(),
    priceBook: z.boolean(),
    advisorAlerts: z.boolean(),
    customerTexts: z.boolean(),
    moneyView: z.boolean(),
    offlineIndicator: z.boolean(),
  }),
  businessSize: z.enum(["solo", "small_team", "company"]).nullable().optional(),
});

/**
 * Saves the business's feature toggles (Setup → Features). Office
 * only. Disabled features are hidden, never deleted. Degrades with a
 * plain error if migration 0007 has not run yet.
 */
export async function updateFeatures(input: z.infer<typeof updateFeaturesRequest>) {
  const args = updateFeaturesRequest.parse(input);
  const sess = await requireSess();
  requireOffice(sess);
  const admin = createServiceSupabaseClient();
  const patch: Record<string, unknown> = {
    features: sanitizeFeatures(args.features),
    updated_at: new Date().toISOString(),
  };
  if (args.businessSize !== undefined) patch.business_size = args.businessSize;
  const { error } = await admin.from("workspaces").update(patch).eq("id", sess.wsId);
  if (error) {
    if (/features|business_size|column/i.test(error.message)) {
      throw new Error(
        "Feature settings aren't available yet — the database update for them hasn't run. Nothing was changed.",
      );
    }
    throw dbError("Saving feature settings", error);
  }
  return { ok: true as const, features: sanitizeFeatures(args.features) };
}

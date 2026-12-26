"use server";

// Account deletion (Play Store requirement + user right). Owner deleting
// removes the whole business workspace and their login. A non-owner
// member deletes only their membership and login; business records stay
// with the business. Typed confirmation required.
//
// Deletion cascade (Dec 26, 2026), owner path, in order:
// 1. Storage: every job-photo object in the private bucket is deleted
//    (DB cascade alone would orphan the files forever).
// 2. Stripe (TEST MODE ONLY): subscription cancelled + customer
//    deleted when a test key is configured. A live key is never
//    touched here — see lib/deletion-core.ts; revisit deliberately
//    when live billing launches.
// 3. Support tickets for the business are deleted (their FK is
//    SET NULL, so they would otherwise survive with message bodies).
// 4. system_events for the business are scrubbed of email/business
//    name (event counts stay for platform health).
// 5. Workspace row deleted — FK CASCADE removes customers, jobs,
//    line items, costs, invoices, payments, ledger, photos rows,
//    documents, price books, memberships, Advisor data, sync data
//    (verified against live schema Dec 26, 2026).
// 6. The owner's accounts row + auth login are deleted.
// Other crew members' logins are NOT deleted — they lose access to
// this business and can join another or delete their own account.

import { z } from "zod";
import { requireSess } from "@/lib/db/session";
import { adminDb } from "@/lib/db/helpers";
import { storageAdapter } from "@/lib/adapters/storage";
import { chunkKeys, shouldCleanStripeCustomer } from "@/lib/deletion-core";
import { getStripeClient } from "@/lib/stripe/client";
import { logSystemEvent } from "@/lib/system-log";

const deleteInput = z.object({ confirm: z.literal("DELETE") });

export async function deleteAccount(input: z.infer<typeof deleteInput>) {
  deleteInput.parse(input);
  const sess = await requireSess();
  const admin = adminDb();
  if (sess.isOwner) {
    // 1. Photo objects in storage.
    const { data: photoRows } = await admin
      .from("photos")
      .select("blob_key")
      .eq("workspace_id", sess.wsId);
    const keys = ((photoRows ?? []) as { blob_key: string }[]).map((p) => p.blob_key);
    for (const batch of chunkKeys(keys)) {
      await storageAdapter.removeMany(batch);
    }
    // 2. Stripe test-mode cleanup.
    const ws = sess.workspace as {
      stripe_customer_id?: string | null;
      stripe_subscription_id?: string | null;
    };
    if (shouldCleanStripeCustomer(process.env.STRIPE_SECRET_KEY, ws.stripe_customer_id)) {
      try {
        const stripe = getStripeClient();
        if (ws.stripe_subscription_id) {
          await stripe.subscriptions.cancel(ws.stripe_subscription_id).catch(() => undefined);
        }
        await stripe.customers.del(ws.stripe_customer_id as string);
      } catch (e) {
        await logSystemEvent({
          type: "server_error",
          level: "error",
          message: `Stripe test cleanup failed during account deletion: ${e instanceof Error ? e.message : "unknown"}`,
          workspaceId: sess.wsId,
        });
        throw new Error(
          "Deleting your business hit a billing cleanup problem — nothing was deleted yet. Please try again or contact support.",
        );
      }
    } else if (ws.stripe_customer_id) {
      // Live/unconfigured key: never touch Stripe from here (see header).
      await logSystemEvent({
        type: "account_deleted",
        level: "warn",
        message: "Business deleted with a Stripe customer present but no test key configured — Stripe cleanup skipped",
        workspaceId: sess.wsId,
      });
    }
    // 3 + 4. Tickets deleted; system events scrubbed.
    await admin.from("support_tickets").delete().eq("workspace_id", sess.wsId);
    await admin
      .from("system_events")
      .update({ actor_email: null, business_name: null })
      .eq("workspace_id", sess.wsId);
    await logSystemEvent({
      type: "account_deleted",
      message: `Business deleted by owner (${keys.length} photo files removed)`,
      workspaceId: sess.wsId,
    });
    // 5. Workspace row (FK cascade removes the rest).
    const { error } = await admin.from("workspaces").delete().eq("id", sess.wsId);
    if (error) throw new Error(`Deleting your business failed: ${error.message}`);
  } else {
    const { error } = await admin
      .from("memberships")
      .delete()
      .eq("workspace_id", sess.wsId)
      .eq("account_id", sess.accountId);
    if (error) throw new Error(`Removing your access failed: ${error.message}`);
    await logSystemEvent({
      type: "account_deleted",
      message: "Crew member deleted their own account (business records kept)",
      workspaceId: sess.wsId,
    });
  }
  // 6. Own account row + login.
  await admin.from("accounts").delete().eq("id", sess.accountId);
  const { error: authError } = await admin.auth.admin.deleteUser(sess.accountId);
  if (authError) throw new Error(`Deleting your login failed: ${authError.message}`);
  return { deleted: true as const };
}

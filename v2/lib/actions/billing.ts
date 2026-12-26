// Billing actions — the contractor's OWN subscription (Stage 3 scope).
// Office + owner only. Customer card payments are Stage 4 and are NOT
// built here. All Stripe state is cached from the webhook, never from
// the Checkout redirect.

"use server";

import { z } from "zod";
import { requireOffice, requireSess } from "@/lib/db/session";
import {
  createCheckoutSession,
  createPortalSession,
  getWorkspaceSubscription,
} from "@/lib/stripe/subscriptions";
import { stripePlansConfigured } from "@/lib/stripe/client";
import { getAuthAccount, workspaceInTrial, workspaceTrialEndsAt } from "@/lib/db/session";
import { adminDb, dbError } from "@/lib/db/helpers";

/** The workspace's cached subscription state, for Setup → Billing. */
export async function getBillingStatus() {
  const sess = await requireSess();
  requireOffice(sess);
  const sub = await getWorkspaceSubscription(sess.wsId);
  const trialEnds = workspaceTrialEndsAt(sess.workspace);
  return {
    status: sub.status,
    currentPeriodEnd: sub.currentPeriodEnd,
    hasSubscription: sub.stripeSubscriptionId != null,
    plans: stripePlansConfigured(),
    inTrial: workspaceInTrial(sess.workspace),
    trialStartedAt: sess.workspace.trial_started_at ?? null,
    trialEndsAt: trialEnds?.toISOString() ?? null,
    trialDaysLeft: trialEnds
      ? Math.max(0, Math.ceil((trialEnds.getTime() - Date.now()) / 86_400_000))
      : null,
    businessCreatedAt: sess.workspace.created_at ?? null,
  };
}

const checkoutRequest = z.object({ plan: z.enum(["monthly", "annual"]).default("monthly") });

/**
 * Starts a Stripe Checkout session for the $49.99/mo (or $499/yr billed annually) test price.
 * Returns the hosted Checkout URL — the frontend redirects there.
 * Office + owner only.
 */
export async function startSubscriptionCheckout(
  input: z.infer<typeof checkoutRequest>,
) {
  const sess = await requireSess();
  requireOffice(sess);
  if (!sess.isOwner) {
    throw new Error("Only the business owner can start the subscription.");
  }
  const { userEmail } = await getAuthAccount();
  const { plan } = checkoutRequest.parse(input ?? {});
  const { url, sessionId } = await createCheckoutSession({
    workspaceId: sess.wsId,
    businessName: sess.workspace.business_name,
    email: userEmail ?? "",
    plan,
    trialEndsAt: workspaceTrialEndsAt(sess.workspace),
  });
  if (!url) throw new Error("Stripe did not return a Checkout page — please try again.");
  return { url, sessionId };
}

/** Opens the Stripe billing portal (card update / cancel, test mode). */
export async function openBillingPortal() {
  const sess = await requireSess();
  requireOffice(sess);
  if (!sess.isOwner) {
    throw new Error("Only the business owner can open billing.");
  }
  return createPortalSession({ workspaceId: sess.wsId });
}

/**
 * Starts the free two-month trial (opt-in, no card asked). Logs the
 * start and end on the workspace; during the trial the business has
 * full paid-plan access, and when it ends unpaid it drops back to
 * the free tier automatically. One trial per business. Owner only.
 */
export async function startFreeTrial() {
  const sess = await requireSess();
  requireOffice(sess);
  if (!sess.isOwner) {
    throw new Error("Only the business owner can start the free trial.");
  }
  if (sess.workspace.trial_started_at) {
    throw new Error("The free trial was already started for this business.");
  }
  const started = new Date();
  const ends = new Date(started);
  ends.setMonth(ends.getMonth() + 2);
  const { error } = await adminDb()
    .from("workspaces")
    .update({
      trial_started_at: started.toISOString(),
      trial_ends_at: ends.toISOString(),
      updated_at: started.toISOString(),
    })
    .eq("id", sess.wsId);
  if (error) throw dbError("Starting the free trial", error);
  return { trialStartedAt: started.toISOString(), trialEndsAt: ends.toISOString() };
}

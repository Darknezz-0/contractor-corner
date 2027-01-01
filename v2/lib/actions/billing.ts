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
import {
  stripeCheckoutConfigured,
  stripeCheckoutMissing,
  stripePlansConfigured,
} from "@/lib/stripe/client";
import {
  isBillingConfigError,
  paymentsNotOpenMessage,
} from "@/lib/stripe/billing-message";
import { getAuthAccount, workspaceInTrial, workspaceTrialEndsAt } from "@/lib/db/session";
import { featureEnabled } from "@/lib/flags";
import { adminDb, dbError } from "@/lib/db/helpers";
import { logSystemEvent } from "@/lib/system-log";

/** The workspace's cached subscription state, for Setup → Subscription & Billing. */
export async function getBillingStatus() {
  const sess = await requireSess();
  requireOffice(sess);
  const sub = await getWorkspaceSubscription(sess.wsId);
  const trialEnds = workspaceTrialEndsAt(sess.workspace);
  return {
    status: sub.status,
    currentPeriodEnd: sub.currentPeriodEnd,
    paidThrough: sub.paidThrough,
    cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
    hasSubscription: sub.stripeSubscriptionId != null,
    plans: stripePlansConfigured(),
    // True only when checkout can actually open (secret key + price).
    // Price ids alone made buttons look live while every tap failed.
    paymentsOpen:
      featureEnabled("billing_checkout") &&
      stripeCheckoutConfigured("monthly") &&
      stripeCheckoutConfigured("annual"),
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
  const trialEndsAt = workspaceTrialEndsAt(sess.workspace);
  const notOpen = () =>
    paymentsNotOpenMessage({
      inTrial: workspaceInTrial(sess.workspace),
      trialEndsAt,
    });
  // Payment not configured yet (e.g. STRIPE_SECRET_KEY not in Vercel):
  // log the real cause server-side, return plain honest copy. Returning
  // (not throwing) matters — Next redacts thrown server-action errors
  // in production, which is how this became "Something went wrong."
  const missing = stripeCheckoutMissing(plan);
  if (!featureEnabled("billing_checkout")) missing.push("FLAG_BILLING_CHECKOUT");
  if (missing.length > 0) {
    console.error(
      `[billing] checkout blocked: missing env ${missing.join(", ")} (workspace ${sess.wsId}, plan ${plan})`,
    );
    await logSystemEvent({ type: "checkout_failed", level: "warn", message: `Checkout blocked, payments not configured (missing ${missing.join(", ")})`, actorEmail: userEmail, workspaceId: sess.wsId, businessName: sess.workspace.business_name, detail: { plan } });
    return { url: null, sessionId: null, error: notOpen() };
  }
  try {
    const { url, sessionId } = await createCheckoutSession({
      workspaceId: sess.wsId,
      businessName: sess.workspace.business_name,
      email: userEmail ?? "",
      plan,
      trialEndsAt,
    });
    if (!url) {
      await logSystemEvent({ type: "checkout_failed", level: "error", message: "Checkout session created without a URL", actorEmail: userEmail, workspaceId: sess.wsId, businessName: sess.workspace.business_name, detail: { plan } });
      return {
        url: null,
        sessionId: null,
        error: "Checkout didn't open — please try again in a minute.",
      };
    }
    await logSystemEvent({ type: "checkout_attempt", message: `Checkout opened (${plan})`, actorEmail: userEmail, workspaceId: sess.wsId, businessName: sess.workspace.business_name, detail: { plan } });
    return { url, sessionId, error: null };
  } catch (e) {
    console.error(
      `[billing] checkout failed (workspace ${sess.wsId}, plan ${plan}):`,
      e instanceof Error ? e.message : e,
    );
    await logSystemEvent({ type: "checkout_failed", level: "error", message: `Checkout failed: ${e instanceof Error ? e.message : "unknown"}`, actorEmail: userEmail, workspaceId: sess.wsId, businessName: sess.workspace.business_name, detail: { plan } });
    return {
      url: null,
      sessionId: null,
      error: isBillingConfigError(e)
        ? notOpen()
        : "Checkout didn't open — please try again in a minute.",
    };
  }
}

/** Opens the Stripe billing portal (card update / cancel, test mode). */
export async function openBillingPortal() {
  const sess = await requireSess();
  requireOffice(sess);
  if (!sess.isOwner) {
    throw new Error("Only the business owner can open billing.");
  }
  const missing = stripeCheckoutMissing("monthly").filter(
    (n) => n === "STRIPE_SECRET_KEY",
  );
  if (missing.length > 0) {
    console.error(
      `[billing] portal blocked: missing env ${missing.join(", ")} (workspace ${sess.wsId})`,
    );
    return {
      url: null,
      error: paymentsNotOpenMessage({
        inTrial: workspaceInTrial(sess.workspace),
        trialEndsAt: workspaceTrialEndsAt(sess.workspace),
      }),
    };
  }
  try {
    const { url } = await createPortalSession({ workspaceId: sess.wsId });
    return { url, error: null };
  } catch (e) {
    console.error(
      `[billing] portal failed (workspace ${sess.wsId}):`,
      e instanceof Error ? e.message : e,
    );
    return {
      url: null,
      error: isBillingConfigError(e)
        ? paymentsNotOpenMessage({
            inTrial: workspaceInTrial(sess.workspace),
            trialEndsAt: workspaceTrialEndsAt(sess.workspace),
          })
        : "Billing didn't open — please try again in a minute.",
    };
  }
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
  // Return plain copy instead of throwing: Next redacts thrown
  // server-action errors in production, which would hide the real
  // reason behind a generic message (same rule as checkout above).
  if (!sess.isOwner) {
    return {
      ok: false as const,
      error: "Only the business owner can start the free trial.",
      trialStartedAt: null,
      trialEndsAt: null,
    };
  }
  if (sess.workspace.trial_started_at) {
    return {
      ok: false as const,
      error: "The free trial was already started for this business.",
      trialStartedAt: sess.workspace.trial_started_at,
      trialEndsAt: workspaceTrialEndsAt(sess.workspace)?.toISOString() ?? null,
    };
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
  if (error) {
    console.error(
      `[billing] startFreeTrial failed (workspace ${sess.wsId}):`,
      dbError("Starting the free trial", error).message,
    );
    return {
      ok: false as const,
      error: "The free trial didn't start — please try again in a minute.",
      trialStartedAt: null,
      trialEndsAt: null,
    };
  }
  await logSystemEvent({ type: "trial_started", message: `Free trial started, ends ${ends.toISOString().slice(0, 10)}`, actorEmail: sess.userEmail, workspaceId: sess.wsId, businessName: sess.workspace.business_name });
  return {
    ok: true as const,
    error: null,
    trialStartedAt: started.toISOString(),
    trialEndsAt: ends.toISOString(),
  };
}

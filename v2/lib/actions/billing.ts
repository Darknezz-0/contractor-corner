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
import { getAuthAccount } from "@/lib/db/session";

/** The workspace's cached subscription state, for Setup → Billing. */
export async function getBillingStatus() {
  const sess = await requireSess();
  requireOffice(sess);
  const sub = await getWorkspaceSubscription(sess.wsId);
  return {
    status: sub.status,
    currentPeriodEnd: sub.currentPeriodEnd,
    hasSubscription: sub.stripeSubscriptionId != null,
    plans: stripePlansConfigured(),
  };
}

const checkoutRequest = z.object({ plan: z.enum(["monthly", "annual"]).default("monthly") });

/**
 * Starts a Stripe Checkout session for the $99/mo (or $75/mo billed annually) test price.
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

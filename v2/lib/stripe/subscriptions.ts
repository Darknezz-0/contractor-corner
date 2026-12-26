// Subscription bookkeeping for the contractor's own plan.
//
// The plan: "FieldNDesk", one recurring test price of $49.99/mo (or $499/yr billed annually)
// (the BTYH plan figure — Rob's plan, NOT a price Cherylene agreed to;
// HandOff benchmark $200/mo). The test product/price is created once
// via the connected Stripe connector in TEST mode; its price id lives
// in STRIPE_PRICE_ID. Do not create any other product/price in this stage.
//
// What lives where:
// - Stripe is the source of truth for the subscription.
// - `workspaces.stripe_customer_id` / `stripe_subscription_id` /
//   `subscription_status` / `subscription_current_period_end` are a
//   cache, written ONLY from the webhook (never from the Checkout
//   redirect). Cancelling ends access at period end; the app must not
//   hard-lock a business out of its own data on cancellation —
//   read-only access to export data remains.

import type Stripe from "stripe";
import { createServiceSupabaseClient } from "@/lib/supabase/server";
import { getStripeClient, stripePriceId, type BillingPlan } from "./client";
import { checkoutTrial } from "./trial-end";
import { appUrl } from "@/lib/env";

export interface WorkspaceSubscription {
  status: string | null;
  currentPeriodEnd: string | null;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
}

/** Cached subscription state for a workspace (nulls when never subscribed). */
export async function getWorkspaceSubscription(
  workspaceId: number,
): Promise<WorkspaceSubscription> {
  const admin = createServiceSupabaseClient();
  const { data, error } = await admin
    .from("workspaces")
    .select(
      "subscription_status, subscription_current_period_end, stripe_customer_id, stripe_subscription_id",
    )
    .eq("id", workspaceId)
    .maybeSingle();
  if (error) throw new Error(`Could not load the subscription: ${error.message}`);
  const row = (data ?? {}) as {
    subscription_status?: string | null;
    subscription_current_period_end?: string | null;
    stripe_customer_id?: string | null;
    stripe_subscription_id?: string | null;
  };
  return {
    status: row.subscription_status ?? null,
    currentPeriodEnd: row.subscription_current_period_end ?? null,
    stripeCustomerId: row.stripe_customer_id ?? null,
    stripeSubscriptionId: row.stripe_subscription_id ?? null,
  };
}

async function writeWorkspaceSubscription(
  workspaceId: number,
  patch: {
    stripe_customer_id?: string | null;
    stripe_subscription_id?: string | null;
    subscription_status?: string | null;
    subscription_current_period_end?: string | null;
  },
): Promise<void> {
  const admin = createServiceSupabaseClient();
  const { error } = await admin
    .from("workspaces")
    .update(patch)
    .eq("id", workspaceId);
  if (error) throw new Error(`Could not save the subscription: ${error.message}`);
}

/** Find a workspace by its Stripe customer id (webhook path). */
export async function findWorkspaceByStripeCustomer(
  stripeCustomerId: string,
): Promise<number | null> {
  const admin = createServiceSupabaseClient();
  const { data, error } = await admin
    .from("workspaces")
    .select("id")
    .eq("stripe_customer_id", stripeCustomerId)
    .maybeSingle();
  if (error) throw new Error(`Could not look up the business: ${error.message}`);
  return (data as { id: number } | null)?.id ?? null;
}

function subscriptionPatch(sub: Stripe.Subscription) {
  return {
    stripe_customer_id:
      typeof sub.customer === "string" ? sub.customer : sub.customer.id,
    stripe_subscription_id: sub.id,
    subscription_status: sub.status,
    subscription_current_period_end: subscriptionPeriodEnd(sub),
  };
}

/**
 * Current period end for a subscription. Newer Stripe API versions
 * removed `current_period_end` from the Subscription object itself;
 * it lives on the first subscription item. Both shapes are handled.
 */
function subscriptionPeriodEnd(sub: Stripe.Subscription): string | null {
  const fromItem = sub.items?.data?.[0]?.current_period_end;
  const legacy = (sub as unknown as { current_period_end?: number })
    .current_period_end;
  const ts = fromItem ?? legacy;
  return ts ? new Date(ts * 1000).toISOString() : null;
}

/** Apply a subscription create/update event to the workspace cache. */
export async function applySubscriptionEvent(sub: Stripe.Subscription): Promise<void> {
  const customerId =
    typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  const wsId = await findWorkspaceByStripeCustomer(customerId);
  if (wsId == null) return; // Unknown customer — nothing to cache.
  await writeWorkspaceSubscription(wsId, subscriptionPatch(sub));
}

/** Apply a subscription delete event: status becomes "canceled". */
export async function applySubscriptionDeleted(sub: Stripe.Subscription): Promise<void> {
  const customerId =
    typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  const wsId = await findWorkspaceByStripeCustomer(customerId);
  if (wsId == null) return;
  await writeWorkspaceSubscription(wsId, {
    stripe_subscription_id: sub.id,
    subscription_status: "canceled",
    subscription_current_period_end: subscriptionPeriodEnd(sub),
  });
}

/**
 * Create a Checkout session for the $49.99/mo (or $499/yr billed annually) test price. Creates the
 * Stripe customer on first use and stores the id on the workspace
 * (the subscription itself is recorded by the webhook, not here).
 */
export async function createCheckoutSession(args: {
  workspaceId: number;
  businessName: string;
  email: string;
  plan?: BillingPlan;
  /** Free-trial end, when the trial is still running (Rob, Dec 25, 2026). */
  trialEndsAt?: Date | null;
}): Promise<{ url: string | null; sessionId: string }> {
  const stripe = getStripeClient();
  // Price guard (Dec 21, 2026 repricing): never open checkout on a stale
  // Stripe price. Monthly must be $49.99, annual $499 — if the configured
  // test price still carries the old $99/$900 amount, refuse.
  const plan = args.plan ?? "monthly";
  const price = await stripe.prices.retrieve(stripePriceId(plan));
  const expectedCents = plan === "annual" ? 49900 : 4999;
  const expectedInterval = plan === "annual" ? "year" : "month";
  if (
    price.unit_amount !== expectedCents ||
    price.recurring?.interval !== expectedInterval
  ) {
    throw new Error(
      "Billing price is being updated — checkout is paused until the new price is configured. No charge was made.",
    );
  }
  const sub = await getWorkspaceSubscription(args.workspaceId);
  let customerId = sub.stripeCustomerId;
  if (!customerId) {
    const customer = await stripe.customers.create({
      name: args.businessName,
      email: args.email || undefined,
      metadata: { workspace_id: String(args.workspaceId) },
    });
    customerId = customer.id;
    await writeWorkspaceSubscription(args.workspaceId, {
      stripe_customer_id: customerId,
    });
  }
  // Mid-trial subscribe (Rob, Dec 25, 2026): remaining free-trial days
  // pass first — subscription trial_end = trial end, first charge
  // after the trial. No running trial = bill immediately as before.
  const trial = checkoutTrial(args.trialEndsAt);
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    client_reference_id: String(args.workspaceId),
    customer: customerId,
    line_items: [{ price: price.id, quantity: 1 }],
    success_url: `${appUrl()}/setup/billing?billing=success`,
    cancel_url: `${appUrl()}/setup/billing?billing=cancelled`,
    metadata: { workspace_id: String(args.workspaceId), plan: args.plan ?? "monthly" },
    ...(trial ? { expires_at: trial.expiresAtSeconds } : {}),
    subscription_data: {
      metadata: { workspace_id: String(args.workspaceId) },
      ...(trial ? { trial_end: trial.trialEndSeconds } : {}),
    },
  }, { idempotencyKey: `checkout-${args.workspaceId}-${args.plan ?? "monthly"}-${Math.floor(Date.now() / 600000)}${trial ? "-trial" : ""}` });
  return { url: session.url, sessionId: session.id };
}

/** Create a billing-portal session (card update / cancel, test mode). */
export async function createPortalSession(args: {
  workspaceId: number;
}): Promise<{ url: string }> {
  const stripe = getStripeClient();
  const sub = await getWorkspaceSubscription(args.workspaceId);
  if (!sub.stripeCustomerId) {
    throw new Error("No subscription yet — start one from Billing first.");
  }
  const session = await stripe.billingPortal.sessions.create({
    customer: sub.stripeCustomerId,
    return_url: `${appUrl()}/setup/billing`,
  });
  return { url: session.url };
}

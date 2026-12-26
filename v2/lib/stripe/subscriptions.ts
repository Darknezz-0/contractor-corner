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
import {
  subscriptionCachePatch,
  validateRefundRequest,
  type CachedSubscription,
} from "./billing-lifecycle";
import { appUrl } from "@/lib/env";

export interface WorkspaceSubscription {
  status: string | null;
  currentPeriodEnd: string | null;
  /** End of the period actually paid for (migration 0017). */
  paidThrough: string | null;
  /** Cancel scheduled; access to currentPeriodEnd (migration 0017). */
  cancelAtPeriodEnd: boolean;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
}

/** Cached subscription state for a workspace (nulls when never subscribed). */
export async function getWorkspaceSubscription(
  workspaceId: number,
): Promise<WorkspaceSubscription> {
  const admin = createServiceSupabaseClient();
  // Migration 0017 columns may not exist yet on every environment:
  // fall back to the pre-0017 column set instead of failing billing.
  let { data, error } = await admin
    .from("workspaces")
    .select(
      "subscription_status, subscription_current_period_end, subscription_paid_through, subscription_cancel_at_period_end, stripe_customer_id, stripe_subscription_id",
    )
    .eq("id", workspaceId)
    .maybeSingle();
  if (error) {
    ({ data, error } = await admin
      .from("workspaces")
      .select(
        "subscription_status, subscription_current_period_end, stripe_customer_id, stripe_subscription_id",
      )
      .eq("id", workspaceId)
      .maybeSingle());
  }
  if (error) throw new Error(`Could not load the subscription: ${error.message}`);
  const row = (data ?? {}) as {
    subscription_status?: string | null;
    subscription_current_period_end?: string | null;
    subscription_paid_through?: string | null;
    subscription_cancel_at_period_end?: boolean | null;
    stripe_customer_id?: string | null;
    stripe_subscription_id?: string | null;
  };
  return {
    status: row.subscription_status ?? null,
    currentPeriodEnd: row.subscription_current_period_end ?? null,
    paidThrough: row.subscription_paid_through ?? null,
    cancelAtPeriodEnd: row.subscription_cancel_at_period_end === true,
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
    subscription_paid_through?: string | null;
    subscription_cancel_at_period_end?: boolean;
  },
): Promise<void> {
  const admin = createServiceSupabaseClient();
  const { error } = await admin
    .from("workspaces")
    .update(patch)
    .eq("id", workspaceId);
  if (!error) return;
  // Pre-migration-0017 database: retry without the new columns so the
  // webhook still records status/period instead of failing delivery.
  if (
    "subscription_paid_through" in patch ||
    "subscription_cancel_at_period_end" in patch
  ) {
    const {
      subscription_paid_through: _paidThrough,
      subscription_cancel_at_period_end: _cancel,
      ...legacy
    } = patch;
    const retry = await admin
      .from("workspaces")
      .update(legacy)
      .eq("id", workspaceId);
    if (!retry.error) return;
    throw new Error(`Could not save the subscription: ${retry.error.message}`);
  }
  throw new Error(`Could not save the subscription: ${error.message}`);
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

function subscriptionSnapshot(sub: Stripe.Subscription) {
  return {
    status: sub.status,
    currentPeriodEnd: subscriptionPeriodEnd(sub),
    currentPeriodStart: subscriptionPeriodStart(sub),
    cancelAtPeriodEnd: sub.cancel_at_period_end === true,
    cancelAt: sub.cancel_at
      ? new Date(sub.cancel_at * 1000).toISOString()
      : null,
  };
}

async function subscriptionPatch(
  sub: Stripe.Subscription,
  workspaceId: number,
) {
  const existing = await getWorkspaceSubscription(workspaceId);
  const cached: CachedSubscription = subscriptionCachePatch(
    subscriptionSnapshot(sub),
    {
      status: existing.status,
      currentPeriodEnd: existing.currentPeriodEnd,
      paidThrough: existing.paidThrough,
      cancelAtPeriodEnd: existing.cancelAtPeriodEnd,
    },
  );
  return {
    stripe_customer_id:
      typeof sub.customer === "string" ? sub.customer : sub.customer.id,
    stripe_subscription_id: sub.id,
    subscription_status: cached.status,
    subscription_current_period_end: cached.currentPeriodEnd,
    subscription_paid_through: cached.paidThrough,
    subscription_cancel_at_period_end: cached.cancelAtPeriodEnd,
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

/** Start of the current period — the renewal date when past_due. */
function subscriptionPeriodStart(sub: Stripe.Subscription): string | null {
  const fromItem = sub.items?.data?.[0]?.current_period_start;
  const legacy = (sub as unknown as { current_period_start?: number })
    .current_period_start;
  const ts = fromItem ?? legacy;
  return ts ? new Date(ts * 1000).toISOString() : null;
}

/** Apply a subscription create/update event to the workspace cache. */
export async function applySubscriptionEvent(sub: Stripe.Subscription): Promise<void> {
  const customerId =
    typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  const wsId = await findWorkspaceByStripeCustomer(customerId);
  if (wsId == null) return; // Unknown customer — nothing to cache.
  await writeWorkspaceSubscription(wsId, await subscriptionPatch(sub, wsId));
}

/** Apply a subscription delete event: status becomes "canceled". */
export async function applySubscriptionDeleted(sub: Stripe.Subscription): Promise<void> {
  const customerId =
    typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  const wsId = await findWorkspaceByStripeCustomer(customerId);
  if (wsId == null) return;
  const patch = await subscriptionPatch(
    { ...sub, status: "canceled" } as Stripe.Subscription,
    wsId,
  );
  await writeWorkspaceSubscription(wsId, {
    ...patch,
    subscription_status: "canceled",
    subscription_cancel_at_period_end: false,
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

/**
 * Admin refund of the business's latest paid subscription invoice
 * (Platform Admin, Dec 26, 2026). Test-mode only: getStripeClient
 * refuses live keys, so this cannot move real money until live
 * billing is separately approved and that guard is deliberately
 * revisited. Full or partial; the caller audit-logs the result.
 * A refund does not cancel the subscription — cancel separately in
 * the portal/Dashboard if that is the intent.
 */
export async function refundLatestSubscriptionPayment(args: {
  workspaceId: number;
  amountCents?: number | null;
  reason: string;
  confirm: string;
}): Promise<{
  refundId: string;
  status: string | null;
  amountCents: number;
  invoiceId: string;
}> {
  const stripe = getStripeClient(); // throws on live/missing key
  const sub = await getWorkspaceSubscription(args.workspaceId);
  if (!sub.stripeCustomerId) {
    throw new Error("That business has no subscription payment to refund.");
  }
  const invoices = await stripe.invoices.list({
    customer: sub.stripeCustomerId,
    status: "paid",
    limit: 10,
  });
  const invoice = invoices.data.find((i) => (i.amount_paid ?? 0) > 0);
  if (!invoice) {
    throw new Error("That business has no paid subscription invoice to refund.");
  }
  const { amountCents } = validateRefundRequest(
    {
      workspaceId: args.workspaceId,
      amountCents: args.amountCents ?? null,
      reason: args.reason,
      confirm: args.confirm,
    },
    invoice.amount_paid ?? 0,
  );
  // Newer Stripe API: the charge hangs off invoice payments; older
  // shapes expose charge/payment_intent directly. Resolve defensively.
  const raw = invoice as unknown as {
    charge?: string | { id: string } | null;
    payment_intent?: string | { id: string } | null;
    payments?: {
      data?: {
        payment?: {
          charge?: string | { id: string } | null;
          payment_intent?: string | { id: string } | null;
        };
      }[];
    };
  };
  const idOf = (v: string | { id: string } | null | undefined) =>
    typeof v === "string" ? v : v?.id;
  const firstPayment = raw.payments?.data?.[0]?.payment;
  const chargeId = idOf(raw.charge) ?? idOf(firstPayment?.charge);
  const paymentIntentId =
    idOf(raw.payment_intent) ?? idOf(firstPayment?.payment_intent);
  if (!chargeId && !paymentIntentId) {
    throw new Error(
      "Couldn't find the card payment behind that invoice — refund it in the Stripe Dashboard instead.",
    );
  }
  const refund = await stripe.refunds.create(
    {
      ...(chargeId
        ? { charge: chargeId }
        : { payment_intent: paymentIntentId as string }),
      ...(amountCents != null ? { amount: amountCents } : {}),
      metadata: {
        workspace_id: String(args.workspaceId),
        invoice_id: invoice.id ?? "unknown",
        admin_reason: args.reason.trim().slice(0, 200),
      },
    },
    {
      // Double-tap protection: same business/invoice/amount inside a
      // 10-minute window replays the first refund instead of paying twice.
      idempotencyKey: `admin-refund-${args.workspaceId}-${invoice.id}-${amountCents ?? "full"}-${Math.floor(Date.now() / 600000)}`,
    },
  );
  return {
    refundId: refund.id,
    status: refund.status ?? null,
    amountCents: refund.amount,
    invoiceId: invoice.id ?? "unknown",
  };
}

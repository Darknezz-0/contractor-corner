// POST /api/stripe/webhook — Stripe test-mode webhook. Signature-
// verified with STRIPE_WEBHOOK_SECRET. Handles (test mode):
//   checkout.session.completed
//   customer.subscription.created / updated / deleted
//   invoice.payment_failed
// Subscription state is cached on `workspaces` from these events —
// never from the Checkout redirect. A failed payment surfaces as a
// Setup banner (the frontend reads getBillingStatus); no dunning
// emails in this stage. Customer card payments are Stage 4 and are
// NOT handled here.

import { NextResponse } from "next/server";
import type Stripe from "stripe";
import {
  getStripeClient,
  stripeWebhookSecret,
} from "@/lib/stripe/client";
import {
  applySubscriptionDeleted,
  applySubscriptionEvent,
  findWorkspaceByStripeCustomer,
} from "@/lib/stripe/subscriptions";
import { createServiceSupabaseClient } from "@/lib/supabase/server";
import { logServerError, logSystemEvent } from "@/lib/system-log";

export async function POST(req: Request) {
  let event: Stripe.Event;
  try {
    const stripe = getStripeClient();
    const rawBody = await req.text();
    const signature = req.headers.get("stripe-signature");
    if (!signature) {
      return NextResponse.json({ error: "Missing Stripe signature." }, { status: 400 });
    }
    event = stripe.webhooks.constructEvent(
      rawBody,
      signature,
      stripeWebhookSecret(),
    );
  } catch (e) {
    return NextResponse.json(
      { error: `Webhook verification failed: ${e instanceof Error ? e.message : "unknown"}` },
      { status: 400 },
    );
  }

  try {
    // Dedupe: Stripe retries deliveries; process each event once.
    const { createServiceSupabaseClient: svc } = await import("@/lib/supabase/server");
    const { error: dupeError } = await svc().from("stripe_events")
      .insert({ event_id: event.id, event_type: event.type });
    if (dupeError) return NextResponse.json({ received: true, duplicate: true });
    await logSystemEvent({ type: "subscription_event", message: `Stripe webhook: ${event.type}`, detail: { eventType: event.type } });
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;
        if (typeof session.subscription === "string" && session.subscription) {
          const stripe = getStripeClient();
          const sub = await stripe.subscriptions.retrieve(session.subscription);
          await applySubscriptionEvent(sub);
        }
        break;
      }
      case "customer.subscription.created":
      case "customer.subscription.updated": {
        // Re-fetch: never trust the payload snapshot (out-of-order safe).
        const stripe = getStripeClient();
        const sub = await stripe.subscriptions.retrieve(
          (event.data.object as Stripe.Subscription).id,
        );
        await applySubscriptionEvent(sub);
        break;
      }
      case "invoice.paid": {
        const invoice = event.data.object as Stripe.Invoice;
        const subId = typeof (invoice as unknown as { subscription?: unknown }).subscription === "string"
          ? (invoice as unknown as { subscription: string }).subscription : null;
        if (subId) {
          const stripe = getStripeClient();
          await applySubscriptionEvent(await stripe.subscriptions.retrieve(subId));
        }
        break;
      }
      case "customer.subscription.deleted": {
        await applySubscriptionDeleted(event.data.object as Stripe.Subscription);
        break;
      }
      case "invoice.payment_failed": {
        // Surface as a Setup banner via getBillingStatus (status stays
        // whatever Stripe reports; the banner reads the subscription
        // status + a failed-payment flag). Record the failure so the
        // frontend can show "update your card in the billing portal".
        const invoice = event.data.object as Stripe.Invoice;
        const customerId =
          typeof invoice.customer === "string"
            ? invoice.customer
            : invoice.customer?.id;
        if (customerId) {
          const wsId = await findWorkspaceByStripeCustomer(customerId);
          if (wsId != null) {
            const admin = createServiceSupabaseClient();
            await admin
              .from("workspaces")
              .update({ subscription_status: "past_due" })
              .eq("id", wsId);
          }
        }
        break;
      }
      default:
        // Unknown test-mode event: acknowledge, ignore.
        break;
    }
    return NextResponse.json({ received: true });
  } catch (e) {
    await logServerError("Stripe webhook handler failed", e);
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Webhook handler failed." },
      { status: 500 },
    );
  }
}

// Stripe client — TEST MODE ONLY.
//
// - Keys come from env vars (set from the connected Stripe connector,
//   never from chat, never pasted into code or docs).
// - Any code path that would accept a LIVE secret key refuses it: if
//   STRIPE_SECRET_KEY starts with `sk_live_`, this module throws at
//   first use. Same for a live publishable key.
// - All reads are lazy (function calls) so `next build` passes with no
//   Stripe env vars set.
// - Customer card payments (BTYH's customers paying BTYH) are STAGE 4
//   and are NOT built here. This client serves the contractor's own
//   $99/mo (or $75/mo billed annually) subscription only: Checkout + billing portal + webhook.

import Stripe from "stripe";

let cached: Stripe | null = null;

function stripeSecretKey(): string {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    throw new Error(
      "Stripe is not configured — set STRIPE_SECRET_KEY (test mode, see .env.example).",
    );
  }
  if (key.startsWith("sk_live_")) {
    throw new Error(
      "Refusing to run with a live Stripe secret key — this stage is test mode only (sk_test_).",
    );
  }
  if (!key.startsWith("sk_test_")) {
    throw new Error(
      "STRIPE_SECRET_KEY must be a test-mode key (sk_test_…) — this stage is test mode only.",
    );
  }
  return key;
}

export function stripePublishableKey(): string {
  const key = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  if (!key) {
    throw new Error(
      "Stripe is not configured — set NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY (test mode, see .env.example).",
    );
  }
  if (key.startsWith("pk_live_")) {
    throw new Error(
      "Refusing to run with a live Stripe publishable key — this stage is test mode only (pk_test_).",
    );
  }
  return key;
}

export function stripePriceId(): string {
  const id = process.env.STRIPE_PRICE_ID;
  if (!id) {
    throw new Error(
      "Stripe is not configured — set STRIPE_PRICE_ID (the $99/mo (or $75/mo billed annually) test price, see .env.example).",
    );
  }
  return id;
}

export function stripeWebhookSecret(): string {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    throw new Error(
      "Stripe is not configured — set STRIPE_WEBHOOK_SECRET (test webhook, see .env.example).",
    );
  }
  return secret;
}

/** Lazily constructed, test-mode-only Stripe client. */
export function getStripeClient(): Stripe {
  if (cached) return cached;
  cached = new Stripe(stripeSecretKey(), {
    apiVersion: "2025-08-27.basil",
    typescript: true,
  });
  return cached;
}

/** True when Stripe test env vars are present (names only, no values). */
export function hasStripeConfig(): boolean {
  return Boolean(
    process.env.STRIPE_SECRET_KEY &&
      process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY &&
      process.env.STRIPE_WEBHOOK_SECRET &&
      process.env.STRIPE_PRICE_ID,
  );
}

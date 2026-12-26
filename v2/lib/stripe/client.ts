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
//   $49.99/mo (or $499/yr billed annually) subscription only: Checkout + billing portal + webhook.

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

export type BillingPlan = "monthly" | "annual";

/** Test price id for a plan: $49.99/mo monthly, $499/yr annual. */
export function stripePriceId(plan: BillingPlan = "monthly"): string {
  const id =
    plan === "annual"
      ? process.env.STRIPE_PRICE_ID_ANNUAL
      : (process.env.STRIPE_PRICE_ID_MONTHLY ?? process.env.STRIPE_PRICE_ID);
  if (!id) {
    throw new Error(
      `Stripe is not configured — set STRIPE_PRICE_ID_${plan.toUpperCase()} (test price, see .env.example).`,
    );
  }
  return id;
}

/** Which plan prices are configured (names/presence only, for the UI). */
export function stripePlansConfigured(): Record<BillingPlan, boolean> {
  return {
    monthly: Boolean(process.env.STRIPE_PRICE_ID_MONTHLY ?? process.env.STRIPE_PRICE_ID),
    annual: Boolean(process.env.STRIPE_PRICE_ID_ANNUAL),
  };
}

/**
 * Names of the env vars checkout still needs (names only, never values).
 * Checkout needs a test secret key + the plan's price id. Empty = open.
 * Dec 26, 2026: price ids were in Vercel but STRIPE_SECRET_KEY was not,
 * so buttons looked live and every tap failed — the UI must check this.
 */
export function stripeCheckoutMissing(plan: BillingPlan = "monthly"): string[] {
  const missing: string[] = [];
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key || !key.startsWith("sk_test_")) missing.push("STRIPE_SECRET_KEY");
  if (!stripePlansConfigured()[plan]) {
    missing.push(plan === "annual" ? "STRIPE_PRICE_ID_ANNUAL" : "STRIPE_PRICE_ID_MONTHLY");
  }
  return missing;
}

/** True only when checkout can actually open for that plan. */
export function stripeCheckoutConfigured(plan: BillingPlan = "monthly"): boolean {
  return stripeCheckoutMissing(plan).length === 0;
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
      (process.env.STRIPE_PRICE_ID_MONTHLY ?? process.env.STRIPE_PRICE_ID),
  );
}

// Payments adapter — MANUAL only. Port of v2's PaymentProvider interface
// (`record` -> `{ providerRef }`). Payments are recorded by hand (cash,
// check, card in person); nothing is charged through the app.
//
// Customer card payments through Stripe are STAGE 4 and out of scope
// here — do not build a PaymentIntent flow in this adapter. The Stripe
// wiring in lib/stripe/ is the CONTRACTOR's own $49.99/mo (or $499/yr billed annually) subscription
// only (a different surface), not customer payments. `provider_ref` stays
// null and `provider` stays "manual" on every payment row until Stage 4.

export interface PaymentProvider {
  name: string;
  record(args: { amountCents: number; method: string }): Promise<{
    providerRef: string | null;
  }>;
}

export const manualPayments: PaymentProvider = {
  name: "manual",
  async record() {
    return { providerRef: null };
  },
};

export const paymentsAdapter = manualPayments;

/** Human label for Setup's Connected services rows (never the raw name). */
export const PAYMENTS_HUMAN_LABEL = "By hand";

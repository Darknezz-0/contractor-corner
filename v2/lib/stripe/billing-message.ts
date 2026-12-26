// Plain, honest copy for when online payment isn't configured yet
// (e.g. STRIPE_SECRET_KEY not pasted into Vercel). Never show the raw
// config error to a customer — log it server-side, show this instead.

export function paymentsNotOpenMessage(args: {
  inTrial: boolean;
  trialEndsAt?: string | Date | null;
}): string {
  const ends =
    args.trialEndsAt instanceof Date
      ? args.trialEndsAt.toISOString().slice(0, 10)
      : args.trialEndsAt
        ? String(args.trialEndsAt).slice(0, 10)
        : null;
  if (args.inTrial && ends) {
    return `Online payment setup is finishing — your free trial runs until ${ends}, no card needed yet. We'll email you when subscribing opens.`;
  }
  if (args.inTrial) {
    return "Online payment setup is finishing — your free trial is running, no card needed yet. We'll email you when subscribing opens.";
  }
  return "Online payment setup is finishing — you're on the free plan (4 jobs a month) and no card is needed yet. We'll email you when subscribing opens.";
}

/** True for errors caused by missing/invalid Stripe config (not user error). */
export function isBillingConfigError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : "";
  return /Stripe is not configured|STRIPE_SECRET_KEY|STRIPE_PRICE_ID|test-mode key|live Stripe/i.test(
    msg,
  );
}

// Mid-trial subscribe (Rob, Dec 25, 2026): if a business subscribes
// during its free two-month trial, the remaining trial days pass
// first — Stripe's subscription trial_end is set to the trial end
// date so the first charge lands after the trial, never double-pay.
//
// Stripe Checkout requires trial_end at least 48 hours beyond the
// session's expiry. So when the trial ends sooner than that, the
// Stripe trial is padded to the minimum instead of billing
// immediately (at most ~2 extra free days, in the customer's favor).
// The session expiry is rounded to the same 10-minute bucket as the
// checkout idempotency key so a retry inside the bucket reuses
// identical parameters.

export interface CheckoutTrial {
  /** Unix seconds for subscription_data.trial_end. */
  trialEndSeconds: number;
  /** Unix seconds for the Checkout session expires_at. */
  expiresAtSeconds: number;
}

const BUCKET_MS = 600_000; // 10 minutes, matches checkout idempotency key
const SESSION_LIFE_SECONDS = 3_600; // complete checkout within ~1 hour
const STRIPE_MIN_TRIAL_AFTER_EXPIRY_SECONDS = 48 * 3_600;
const BUFFER_SECONDS = 300;

/**
 * Stripe trial parameters for a checkout started now, or null when
 * there is no running trial (bill immediately as before).
 */
export function checkoutTrial(
  trialEndsAt: Date | null | undefined,
  nowMs: number = Date.now(),
): CheckoutTrial | null {
  if (!trialEndsAt) return null;
  const trialEndMs = trialEndsAt.getTime();
  if (!Number.isFinite(trialEndMs) || trialEndMs <= nowMs) return null;

  const bucketStartSeconds = Math.floor(nowMs / BUCKET_MS) * (BUCKET_MS / 1000);
  const expiresAtSeconds =
    bucketStartSeconds + BUCKET_MS / 1000 + SESSION_LIFE_SECONDS;
  const minTrialEndSeconds =
    expiresAtSeconds + STRIPE_MIN_TRIAL_AFTER_EXPIRY_SECONDS + BUFFER_SECONDS;
  const trialEndSeconds = Math.max(
    Math.floor(trialEndMs / 1000),
    minTrialEndSeconds,
  );
  return { trialEndSeconds, expiresAtSeconds };
}

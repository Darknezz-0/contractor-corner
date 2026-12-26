// Pure helpers for the account/business deletion cascade.
// Dependency-free so tests import directly. The cascade itself lives
// in lib/actions/account.ts.

/**
 * Stripe cleanup on deletion runs ONLY against a test-mode key.
 * The whole app is test-mode-only today (lib/stripe/client.ts
 * refuses live keys); when live billing launches, this guard must
 * be revisited deliberately so deleting a business also cancels its
 * real subscription — it must never happen by accident.
 */
export function shouldCleanStripeCustomer(
  secretKey: string | undefined,
  stripeCustomerId: string | null | undefined,
): boolean {
  return Boolean(stripeCustomerId) && Boolean(secretKey?.startsWith("sk_test_"));
}

/** Split storage keys into remove() batches (Supabase caps batch size). */
export function chunkKeys(keys: string[], size = 100): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < keys.length; i += size) out.push(keys.slice(i, i + size));
  return out;
}

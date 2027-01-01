// Billing lifecycle rules (Rob, Dec 20 + Dec 26, 2026) — pure helpers,
// unit-tested in tests/billing-lifecycle.test.ts.
//
// The rules:
// - Failed card: full-plan access runs to the end of the period already
//   PAID for, then the business drops to the free plan (4 jobs/month).
//   No extra grace days. Records stay readable/exportable either way.
// - Cancel (monthly or annual, mid-term): access to the period end
//   already paid for, no proration refund, no further charges. Stripe
//   keeps the subscription `active` with cancel_at_period_end (or
//   cancel_at in flexible billing mode) until the period ends, then
//   sends customer.subscription.deleted.
// - Refunds are an admin action, test-mode only until live billing is
//   separately approved (the Stripe client refuses live keys outright).
//
// Why `paidThrough` is tracked separately from the period end: when a
// renewal payment fails, Stripe advances the subscription's current
// period into the NEW (unpaid) period and marks it past_due. Reading
// access off current_period_end would hand a past_due annual customer
// up to a year of unpaid full access. paidThrough only advances when
// the subscription is active/trialing (i.e. the period was paid for).

export interface SubscriptionSnapshot {
  status: string;
  /** End of Stripe's current period (may be an unpaid period). */
  currentPeriodEnd: string | null;
  /** Start of Stripe's current period (= renewal date when past_due). */
  currentPeriodStart: string | null;
  cancelAtPeriodEnd: boolean;
  cancelAt: string | null;
}

export interface CachedSubscription {
  status: string | null;
  currentPeriodEnd: string | null;
  paidThrough: string | null;
  cancelAtPeriodEnd: boolean;
}

/** True when a cancel is scheduled to take effect at the period end. */
export function cancelScheduled(snap: SubscriptionSnapshot): boolean {
  return snap.cancelAtPeriodEnd || snap.cancelAt != null;
}

/**
 * The cache patch for a subscription event. paidThrough advances only
 * on active/trialing; on past_due/unpaid/incomplete it stays at the
 * last paid date (falling back to the current period's start, which is
 * the renewal date the failed invoice was for).
 */
export function subscriptionCachePatch(
  snap: SubscriptionSnapshot,
  existing: CachedSubscription | null,
): CachedSubscription {
  const status = snap.status.toLowerCase();
  let paidThrough: string | null;
  if (status === "active" || status === "trialing") {
    paidThrough = snap.currentPeriodEnd ?? existing?.paidThrough ?? null;
  } else if (status === "canceled") {
    paidThrough = existing?.paidThrough ?? snap.currentPeriodEnd;
  } else {
    // past_due / unpaid / incomplete / paused: never advance.
    paidThrough =
      existing?.paidThrough ??
      snap.currentPeriodStart ??
      existing?.currentPeriodEnd ??
      null;
  }
  return {
    status: snap.status,
    currentPeriodEnd: snap.currentPeriodEnd,
    paidThrough,
    cancelAtPeriodEnd: cancelScheduled(snap),
  };
}

/**
 * Full-plan access from cached subscription state alone (trial and
 * manual is_paid overrides live in workspaceIsPaid). Active/trialing
 * includes a scheduled cancel — access runs to the period end.
 * Past_due runs only to paidThrough. Everything else is free plan.
 */
export function subscriptionGrantsAccess(
  cached: Pick<CachedSubscription, "status" | "paidThrough">,
  now: Date = new Date(),
): boolean {
  const s = (cached.status ?? "").toLowerCase();
  if (s === "active" || s === "trialing") return true;
  if (s === "past_due" && cached.paidThrough) {
    return now.getTime() < new Date(cached.paidThrough).getTime();
  }
  return false;
}

function money(cents: number | null | undefined, currency = "usd"): string | null {
  if (cents == null || !Number.isFinite(cents)) return null;
  const sign = currency.toLowerCase() === "usd" ? "$" : "";
  return `${sign}${(cents / 100).toFixed(2)}${sign ? "" : ` ${currency.toUpperCase()}`}`;
}

function dateOnly(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : null;
}

/**
 * Failed-payment email to the business owner (sent via Resend from the
 * invoice.payment_failed webhook). Plain copy, no card details, tells
 * them exactly what happens and when: update the card in
 * Setup → Subscription & Billing, access runs to the paid-through date, then free
 * plan — records stay saved and exportable.
 */
export function failedPaymentEmail(args: {
  businessName: string | null;
  amountDueCents: number | null;
  currency?: string;
  paidThrough: string | null;
  nextAttemptAt: string | null;
  appUrl: string;
}): { subject: string; text: string } {
  const amount = money(args.amountDueCents, args.currency);
  const until = dateOnly(args.paidThrough);
  const retry = dateOnly(args.nextAttemptAt);
  const lines = [
    `Hi ${args.businessName?.trim() || "there"},`,
    "",
    `Your FieldNDesk subscription payment${amount ? ` of ${amount}` : ""} didn't go through. This usually means the card expired or was replaced.`,
    "",
    "To keep the full plan, update your card here:",
    `${args.appUrl.replace(/\/$/, "")}/setup/billing`,
    "Open Setup → Subscription & Billing → Manage subscription & billing and enter a working card.",
    "",
  ];
  if (retry) {
    lines.push(`We'll automatically retry the payment around ${retry}.`, "");
  }
  if (until) {
    lines.push(
      `Your full-plan access runs until ${until} (the period you already paid for). If the payment still hasn't gone through by then, your account returns to the free plan (4 jobs a month). All your jobs and records stay saved and exportable either way — nothing is deleted.`,
      "",
    );
  } else {
    lines.push(
      "If the payment still doesn't go through, your account returns to the free plan (4 jobs a month). All your jobs and records stay saved and exportable either way — nothing is deleted.",
      "",
    );
  }
  lines.push("Questions? Reply to this email.", "", "FieldNDesk");
  return {
    subject: "Your FieldNDesk payment didn't go through — update your card",
    text: lines.join("\n"),
  };
}

export interface RefundRequest {
  workspaceId: number;
  /** Partial refund in cents; null/undefined = refund the full payment. */
  amountCents?: number | null;
  reason: string;
  /** Must be the literal word REFUND — a deliberate-confirm guard. */
  confirm: string;
}

/**
 * Validate an admin refund request before any Stripe call. Returns the
 * normalized amount (null = full) or throws a plain-language error.
 * The amount is checked against the actual payment again server-side.
 */
export function validateRefundRequest(
  req: RefundRequest,
  amountPaidCents: number,
): { amountCents: number | null } {
  if (!Number.isInteger(req.workspaceId) || req.workspaceId <= 0) {
    throw new Error("Pick a business first.");
  }
  if (req.confirm.trim() !== "REFUND") {
    throw new Error("Type REFUND to confirm the refund.");
  }
  if (!req.reason.trim()) {
    throw new Error("Give a reason for the refund — it goes in the audit log.");
  }
  if (amountPaidCents <= 0) {
    throw new Error("That business has no paid subscription payment to refund.");
  }
  if (req.amountCents == null) return { amountCents: null };
  if (
    !Number.isInteger(req.amountCents) ||
    req.amountCents <= 0 ||
    req.amountCents > amountPaidCents
  ) {
    throw new Error(
      `Refund amount must be between $0.01 and ${money(amountPaidCents)}.`,
    );
  }
  return { amountCents: req.amountCents };
}

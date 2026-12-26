// Billing lifecycle (Dec 26, 2026): failed card -> free at paid-through,
// cancel -> access to period end, refund validation, kill switches.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  failedPaymentEmail,
  subscriptionCachePatch,
  subscriptionGrantsAccess,
  validateRefundRequest,
  type SubscriptionSnapshot,
} from "../lib/stripe/billing-lifecycle";
import { workspaceIsPaid } from "../lib/db/session";
import { featureEnabled } from "../lib/flags";
import type { WorkspaceRow } from "../lib/db/types";

const ws = (patch: Partial<WorkspaceRow>): WorkspaceRow =>
  ({ id: 1, business_name: "T", ...patch }) as WorkspaceRow;

const snap = (patch: Partial<SubscriptionSnapshot>): SubscriptionSnapshot => ({
  status: "active",
  currentPeriodEnd: "2027-01-26T00:00:00.000Z",
  currentPeriodStart: "2026-12-26T00:00:00.000Z",
  cancelAtPeriodEnd: false,
  cancelAt: null,
  ...patch,
});

test("active subscription advances paid-through to period end", () => {
  const cached = subscriptionCachePatch(snap({}), null);
  assert.equal(cached.paidThrough, "2027-01-26T00:00:00.000Z");
  assert.equal(subscriptionGrantsAccess(cached, new Date("2027-06-01")), true);
});

test("failed annual renewal does not advance paid-through into the unpaid year", () => {
  // Was active, paid through 2026-12-26. Renewal fails: Stripe marks
  // past_due and advances the period to Dec 2026 -> Dec 2027 unpaid.
  const cached = subscriptionCachePatch(
    snap({
      status: "past_due",
      currentPeriodStart: "2026-12-26T00:00:00.000Z",
      currentPeriodEnd: "2027-12-26T00:00:00.000Z",
    }),
    {
      status: "active",
      currentPeriodEnd: "2026-12-26T00:00:00.000Z",
      paidThrough: "2026-12-26T00:00:00.000Z",
      cancelAtPeriodEnd: false,
    },
  );
  assert.equal(cached.paidThrough, "2026-12-26T00:00:00.000Z");
  assert.equal(cached.currentPeriodEnd, "2027-12-26T00:00:00.000Z");
  // Access ends at paid-through, not a year later.
  assert.equal(subscriptionGrantsAccess(cached, new Date("2026-12-25")), true);
  assert.equal(subscriptionGrantsAccess(cached, new Date("2026-12-27")), false);
  assert.equal(subscriptionGrantsAccess(cached, new Date("2027-06-01")), false);
});

test("past_due first seen without cache falls back to period start", () => {
  const cached = subscriptionCachePatch(
    snap({ status: "past_due" }),
    null,
  );
  assert.equal(cached.paidThrough, "2026-12-26T00:00:00.000Z");
});

test("workspaceIsPaid: past_due reads paid-through, ignores unpaid period end", () => {
  const past = new Date(Date.now() - 86_400_000).toISOString();
  const future = new Date(Date.now() + 365 * 86_400_000).toISOString();
  assert.equal(
    workspaceIsPaid(ws({
      subscription_status: "past_due",
      subscription_paid_through: past,
      subscription_current_period_end: future,
    })),
    false,
  );
  assert.equal(
    workspaceIsPaid(ws({
      subscription_status: "past_due",
      subscription_paid_through: future,
      subscription_current_period_end: future,
    })),
    true,
  );
  // Post-migration null paid-through = nothing paid = free.
  assert.equal(
    workspaceIsPaid(ws({
      subscription_status: "past_due",
      subscription_paid_through: null,
      subscription_current_period_end: future,
    })),
    false,
  );
});

test("mid-term cancel keeps access to period end (annual included)", () => {
  const cached = subscriptionCachePatch(
    snap({ cancelAtPeriodEnd: true }),
    null,
  );
  assert.equal(cached.cancelAtPeriodEnd, true);
  assert.equal(cached.status, "active");
  assert.equal(subscriptionGrantsAccess(cached, new Date("2027-01-25")), true);
  // Flexible billing mode: cancel_at set, cancel_at_period_end false.
  const flex = subscriptionCachePatch(
    snap({ cancelAt: "2027-01-26T00:00:00.000Z" }),
    null,
  );
  assert.equal(flex.cancelAtPeriodEnd, true);
  // After Stripe deletes it at period end: free.
  const deleted = subscriptionCachePatch(
    snap({ status: "canceled" }),
    cached,
  );
  assert.equal(subscriptionGrantsAccess(deleted, new Date("2027-01-25")), false);
});

test("failed-payment email: amount, retry, paid-through, free plan, no AI label", () => {
  const { subject, text } = failedPaymentEmail({
    businessName: "Acme Handyman",
    amountDueCents: 4999,
    paidThrough: "2027-01-26T00:00:00.000Z",
    nextAttemptAt: "2026-12-29T00:00:00.000Z",
    appUrl: "https://fieldndesk.com/",
  });
  assert.match(subject, /didn't go through/);
  assert.match(text, /\$49\.99/);
  assert.match(text, /retry the payment around 2026-12-29/);
  assert.match(text, /full-plan access runs until 2027-01-26/);
  assert.match(text, /free plan \(4 jobs a month\)/);
  assert.match(text, /https:\/\/fieldndesk\.com\/setup\/billing/);
  assert.doesNotMatch(text, /\bAI\b/);
});

test("refund validation: confirm word, reason, amount bounds", () => {
  const base = { workspaceId: 7, reason: "charged twice", confirm: "REFUND" };
  assert.deepEqual(validateRefundRequest(base, 4999), { amountCents: null });
  assert.deepEqual(
    validateRefundRequest({ ...base, amountCents: 1000 }, 4999),
    { amountCents: 1000 },
  );
  assert.throws(
    () => validateRefundRequest({ ...base, confirm: "refund" }, 4999),
    /Type REFUND/,
  );
  assert.throws(
    () => validateRefundRequest({ ...base, reason: " " }, 4999),
    /reason/,
  );
  assert.throws(
    () => validateRefundRequest({ ...base, amountCents: 5000 }, 4999),
    /between \$0\.01 and \$49\.99/,
  );
  assert.throws(() => validateRefundRequest(base, 0), /no paid/);
});

test("kill switches default on, explicit off wins", () => {
  assert.equal(featureEnabled("billing_checkout", {}), true);
  assert.equal(featureEnabled("billing_checkout", { FLAG_BILLING_CHECKOUT: "off" }), false);
  assert.equal(featureEnabled("admin_refunds", { FLAG_ADMIN_REFUNDS: "0" }), false);
  assert.equal(featureEnabled("advisor_model", { FLAG_ADVISOR_MODEL: "on" }), true);
});

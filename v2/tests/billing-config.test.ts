import { test } from "node:test";
import assert from "node:assert/strict";
import {
  paymentsNotOpenMessage,
  isBillingConfigError,
} from "../lib/stripe/billing-message";
import {
  stripeCheckoutConfigured,
  stripeCheckoutMissing,
} from "../lib/stripe/client";

test("payments-not-open message names trial end, no generic error", () => {
  const msg = paymentsNotOpenMessage({
    inTrial: true,
    trialEndsAt: "2027-02-26T00:00:00.000Z",
  });
  assert.match(msg, /Online payment setup is finishing/);
  assert.match(msg, /free trial runs until 2027-02-26/);
  assert.match(msg, /no card needed yet/);
  assert.match(msg, /email you when subscribing opens/);
  assert.doesNotMatch(msg, /Something went wrong|STRIPE|Stripe is not configured/);
});

test("payments-not-open message outside trial mentions free plan", () => {
  const msg = paymentsNotOpenMessage({ inTrial: false, trialEndsAt: null });
  assert.match(msg, /free plan \(4 jobs a month\)/);
});

test("config errors are recognized, user errors are not", () => {
  assert.equal(
    isBillingConfigError(
      new Error("Stripe is not configured — set STRIPE_SECRET_KEY"),
    ),
    true,
  );
  assert.equal(isBillingConfigError(new Error("card declined")), false);
});

test("checkout configured only with test secret key + price id", () => {
  const saved = { ...process.env };
  try {
    delete process.env.STRIPE_SECRET_KEY;
    process.env.STRIPE_PRICE_ID_MONTHLY = "price_test_monthly";
    process.env.STRIPE_PRICE_ID_ANNUAL = "price_test_annual";
    // The Dec 26 bug: prices present, secret key missing.
    assert.equal(stripeCheckoutConfigured("monthly"), false);
    assert.deepEqual(stripeCheckoutMissing("monthly"), ["STRIPE_SECRET_KEY"]);

    process.env.STRIPE_SECRET_KEY = "sk_live_should_never_open";
    assert.equal(stripeCheckoutConfigured("monthly"), false);

    process.env.STRIPE_SECRET_KEY = "sk_test_example";
    assert.equal(stripeCheckoutConfigured("monthly"), true);
    assert.equal(stripeCheckoutConfigured("annual"), true);
    delete process.env.STRIPE_PRICE_ID_ANNUAL;
    assert.equal(stripeCheckoutConfigured("annual"), false);
  } finally {
    process.env = saved;
  }
});

// Rob, Jan 1, 2027: a subscription page has Subscribe buttons even
// while payment setup is finishing, and the page is named
// "Subscription & Billing" everywhere user-facing.
test("billing page always shows subscribe buttons, named Subscription & Billing", async () => {
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const root = join(process.cwd());
  const setup = readFileSync(join(root, "components/setup.tsx"), "utf8");
  const shell = readFileSync(join(root, "components/shell.tsx"), "utf8");
  assert.match(setup, /Subscribe monthly — \$49\.99\/mo/);
  assert.match(setup, /Subscribe annual — \$499\/yr/);
  assert.doesNotMatch(setup, /!b\.hasSubscription && b\.paymentsOpen \?/);
  assert.match(setup, /title: "Subscription & Billing"/);
  assert.match(shell, /Subscription &amp; Billing/);
});

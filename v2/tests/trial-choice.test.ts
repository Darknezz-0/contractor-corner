// Trial-choice flow tests (Rob approved, Dec 26, 2026): the trial
// is an explicit equal-weight choice, never automatic. Chris's
// business (created 2026-12-26 07:06:54 UTC, trial started
// 07:11:43 UTC via the lone Billing button) is why: a single gold
// button did not register as a decision.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  formatTrialDate,
  shouldOfferTrialChoice,
  trialBannerDismissed,
  trialChoiceCards,
  trialChoiceConfirmation,
  trialEndPreview,
} from "../lib/trial-choice";

test("both cards carry equal weight: same shape, both name the terms", () => {
  const cards = trialChoiceCards("February 26, 2027");
  assert.equal(cards.length, 2);
  assert.equal(cards[0].title, "Start 2 months free");
  assert.equal(cards[1].title, "Stay on the free plan");
  assert.equal(cards[0].benefits.length, cards[1].benefits.length);
  const trial = cards[0].benefits.join(" ");
  assert.match(trial, /unlimited jobs/i);
  assert.match(trial, /crew/i);
  assert.match(trial, /Advisor/);
  assert.match(cards[0].note, /No card\. Ends February 26, 2027\. Then free plan — no charge\./);
  assert.match(cards[1].benefits.join(" "), /4 jobs a month/);
  assert.match(cards[1].note, /Start the trial anytime in Setup → Subscription & Billing\./);
  // No AI wording anywhere on the cards.
  assert.doesNotMatch(JSON.stringify(cards), /\bAI\b/);
});

test("trial end preview is start + 2 calendar months, named plainly", () => {
  const start = new Date(2026, 11, 26, 1, 15);
  assert.equal(formatTrialDate(trialEndPreview(start)), "February 26, 2027");
});

test("confirmation lines name the plan they picked", () => {
  assert.match(
    trialChoiceConfirmation("trial", "2027-02-26T07:11:43.000Z"),
    /You're on the free trial until February 2[56], 2027/,
  );
  assert.match(trialChoiceConfirmation("free"), /You're on the free plan/);
  assert.match(trialChoiceConfirmation("free"), /Setup → Subscription & Billing/);
});

const now = Date.UTC(2026, 11, 26, 12, 0, 0);
const fresh = {
  isOwner: true,
  trialStartedAt: null,
  subscriptionStatus: null,
  businessCreatedAt: new Date(now - 3_600_000).toISOString(),
  now,
};

test("choice is offered to a new business's owner only", () => {
  assert.equal(shouldOfferTrialChoice(fresh), true);
  assert.equal(shouldOfferTrialChoice({ ...fresh, isOwner: false }), false);
});

test("existing users are never forced through the choice", () => {
  // Trial already started (e.g. Chris, 4m49s after creation).
  assert.equal(
    shouldOfferTrialChoice({
      ...fresh,
      trialStartedAt: "2026-12-26T07:11:43.000Z",
    }),
    false,
  );
  // Subscribed.
  assert.equal(
    shouldOfferTrialChoice({ ...fresh, subscriptionStatus: "active" }),
    false,
  );
  // Older business that never started a trial: banner + Billing
  // offer it, onboarding does not ambush them.
  assert.equal(
    shouldOfferTrialChoice({
      ...fresh,
      businessCreatedAt: new Date(now - 30 * 86_400_000).toISOString(),
    }),
    false,
  );
  assert.equal(
    shouldOfferTrialChoice({ ...fresh, businessCreatedAt: null }),
    false,
  );
});

test("banner dismissal is remembered per state, no nag", () => {
  assert.equal(trialBannerDismissed("not-started", "not-started"), true);
  assert.equal(trialBannerDismissed("running", "not-started"), false);
  assert.equal(trialBannerDismissed("not-started", null), false);
});

test("wiring: onboarding final step, Billing mirror, dismissible banner", () => {
  const onboarding = readFileSync("components/onboarding.tsx", "utf8");
  assert.match(onboarding, /How do you want to start\?/);
  assert.match(onboarding, /shouldOfferTrialChoice/);
  assert.match(onboarding, /TrialChoiceCards/);
  assert.match(onboarding, /TrialChoiceConfirmation/);
  // Joiners/claimants never see it: the choice sits inside the
  // creator questionnaire branch, gated on ownership.
  assert.match(onboarding, /isOwner: data\.isOwner/);

  const setup = readFileSync("components/setup.tsx", "utf8");
  assert.match(setup, /TrialChoiceCards/);
  assert.match(setup, /current="free"/);
  // The lone gold start button is gone.
  assert.doesNotMatch(setup, /Start free 2 months — no card required/);

  const shell = readFileSync("components/shell.tsx", "utf8");
  assert.match(shell, /Dismiss this trial note/);
  assert.match(shell, /TRIAL_BANNER_DISMISSED_KEY/);
  assert.match(shell, /trialBannerDismissed/);

  // The trial still has exactly one write path, and business
  // creation does not touch it (never automatic).
  const session = readFileSync("lib/actions/session.ts", "utf8");
  assert.doesNotMatch(session, /trial_started_at:/);
  const billing = readFileSync("lib/actions/billing.ts", "utf8");
  assert.equal(billing.match(/trial_started_at: started/g)?.length, 1);
});

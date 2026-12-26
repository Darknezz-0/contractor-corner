import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFunnel } from "../lib/funnel";
import { analyticsAllowed, parseCookieConsent } from "../lib/cookie-consent";

test("funnel steps carry counts and conversion percentages", () => {
  const steps = buildFunnel({
    signups: 100, businesses: 80, withFirstJob: 40,
    withEstimate: 30, trialStarted: 20, paid: 10,
  });
  assert.equal(steps.length, 6);
  assert.equal(steps[0].label, "Signed up (accounts)");
  assert.equal(steps[0].fromPreviousPct, null);
  assert.equal(steps[0].fromSignupsPct, 100);
  assert.equal(steps[1].fromPreviousPct, 80);
  assert.equal(steps[2].fromPreviousPct, 50);
  assert.equal(steps[2].fromSignupsPct, 40);
  assert.equal(steps[5].fromPreviousPct, 50);
  assert.equal(steps[5].fromSignupsPct, 10);
});

test("funnel with no data reports null percentages, never NaN", () => {
  const steps = buildFunnel({
    signups: 0, businesses: 0, withFirstJob: 0,
    withEstimate: 0, trialStarted: 0, paid: 0,
  });
  for (const s of steps) {
    assert.equal(s.count, 0);
    assert.equal(s.fromPreviousPct, null);
    assert.equal(s.fromSignupsPct, null);
  }
});

test("cookie consent defaults to no analytics until explicit accept", () => {
  assert.equal(parseCookieConsent(null), null);
  assert.equal(parseCookieConsent(undefined), null);
  assert.equal(parseCookieConsent(""), null);
  assert.equal(parseCookieConsent("yes"), null);
  assert.equal(parseCookieConsent("accepted"), "accepted");
  assert.equal(parseCookieConsent("declined"), "declined");
  assert.equal(analyticsAllowed(null), false);
  assert.equal(analyticsAllowed("declined"), false);
  assert.equal(analyticsAllowed("accepted"), true);
});

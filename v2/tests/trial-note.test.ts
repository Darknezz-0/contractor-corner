// Free-trial banner copy tests (Rob, Dec 26, 2026).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { trialNote } from "../lib/trial-note";

const now = Date.UTC(2026, 11, 26);

test("not started: banner signposts the free trial", () => {
  const n = trialNote(
    { inTrial: false, trialStartedAt: null, trialEndsAt: null, subscriptionStatus: null },
    now,
  );
  assert.equal(n?.kind, "not-started");
  assert.match(n?.text ?? "", /2 months can be free/);
  assert.match(n?.text ?? "", /no card/);
});

test("running: banner shows days left", () => {
  const ends = new Date(now + 62 * 86_400_000).toISOString();
  const n = trialNote(
    { inTrial: true, trialStartedAt: new Date(now).toISOString(), trialEndsAt: ends, subscriptionStatus: null },
    now,
  );
  assert.equal(n?.kind, "running");
  assert.match(n?.text ?? "", /62 days left/);
});

test("ended: banner says free plan", () => {
  const n = trialNote(
    {
      inTrial: false,
      trialStartedAt: new Date(now - 70 * 86_400_000).toISOString(),
      trialEndsAt: new Date(now - 8 * 86_400_000).toISOString(),
      subscriptionStatus: null,
    },
    now,
  );
  assert.equal(n?.kind, "ended");
  assert.match(n?.text ?? "", /4 jobs a month/);
});

test("paying subscriber sees no banner", () => {
  assert.equal(
    trialNote(
      { inTrial: false, trialStartedAt: null, trialEndsAt: null, subscriptionStatus: "active" },
      now,
    ),
    null,
  );
});

test("trial note is on sign-in, sign-up, and the app shell", () => {
  const signIn = readFileSync("app/(auth)/sign-in/page.tsx", "utf8");
  const signUp = readFileSync("app/(auth)/sign-up/page.tsx", "utf8");
  const shell = readFileSync("components/shell.tsx", "utf8");
  assert.match(signIn, /2 months free/);
  assert.match(signUp, /2 months free/);
  assert.match(shell, /trialNote/);
  assert.match(shell, /\/setup\/billing/);
});

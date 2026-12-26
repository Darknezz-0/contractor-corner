// Free two-month trial access tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { workspaceInTrial, workspaceIsPaid } from "../lib/db/session";
import { checkoutTrial } from "../lib/stripe/trial-end";
import type { WorkspaceRow } from "../lib/db/types";

const ws = (patch: Partial<WorkspaceRow>): WorkspaceRow =>
  ({ id: 1, business_name: "T", ...patch }) as WorkspaceRow;

test("active trial gives full access", () => {
  const ends = new Date(Date.now() + 30 * 86_400_000).toISOString();
  assert.equal(workspaceInTrial(ws({ trial_ends_at: ends })), true);
  assert.equal(workspaceIsPaid(ws({ trial_ends_at: ends })), true);
});

test("expired trial drops to free tier", () => {
  const ends = new Date(Date.now() - 86_400_000).toISOString();
  assert.equal(workspaceInTrial(ws({ trial_ends_at: ends })), false);
  assert.equal(workspaceIsPaid(ws({ trial_ends_at: ends })), false);
});

test("no trial, no subscription = free", () => {
  assert.equal(workspaceIsPaid(ws({})), false);
});

test("subscription still counts after trial", () => {
  const ends = new Date(Date.now() - 86_400_000).toISOString();
  assert.equal(
    workspaceIsPaid(ws({ trial_ends_at: ends, subscription_status: "active" })),
    true,
  );
});

// Mid-trial subscribe (Rob, Dec 25, 2026): remaining trial passes first.
test("mid-trial checkout sets Stripe trial_end to the trial end", () => {
  const now = Date.now();
  const ends = new Date(now + 30 * 86_400_000);
  const t = checkoutTrial(ends, now);
  assert.ok(t);
  assert.equal(t.trialEndSeconds, Math.floor(ends.getTime() / 1000));
  assert.ok(t.expiresAtSeconds > Math.floor(now / 1000));
});

test("no trial or expired trial bills immediately (no Stripe trial)", () => {
  const now = Date.now();
  assert.equal(checkoutTrial(null, now), null);
  assert.equal(checkoutTrial(undefined, now), null);
  assert.equal(checkoutTrial(new Date(now - 1000), now), null);
});

test("trial ending inside Stripe's 48h floor is padded, not billed now", () => {
  const now = Date.now();
  const ends = new Date(now + 3_600_000); // 1 hour left
  const t = checkoutTrial(ends, now);
  assert.ok(t);
  // At least 48 hours beyond session expiry, per Stripe Checkout rules.
  assert.ok(t.trialEndSeconds >= t.expiresAtSeconds + 48 * 3600);
  assert.ok(t.trialEndSeconds > Math.floor(ends.getTime() / 1000));
});

test("retry inside the same 10-minute bucket reuses identical params", () => {
  const bucket = Math.floor(Date.now() / 600_000) * 600_000;
  const ends = new Date(bucket + 86_400_000);
  assert.deepEqual(checkoutTrial(ends, bucket + 1000), checkoutTrial(ends, bucket + 599_000));
});

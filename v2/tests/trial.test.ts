// Free two-month trial access tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { workspaceInTrial, workspaceIsPaid } from "../lib/db/session";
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

// Free-tier loophole tests — run against a free test account (in-memory
// fake database, no live Supabase, no real customer account).
//
//   npx tsx --test tests/limits.test.ts   (from the v2 directory)
//
// 1. Offline jobs: six jobs queued offline on a free account — the first
//    five sync in, the sixth is refused with the free-limit message, stays
//    queued, and applies once the workspace upgrades.
// 2. Online jobs: saveJob still refuses the sixth job in the month.
// 3. Advisor: 50 check runs are recorded, the 51st is blocked with a
//    clear message, nothing is recorded for the blocked run, and the count
//    survives a fresh client (it lives in the table, not in memory).
// 4. Advisor: dashboard re-checks neither consume the budget nor run
//    once the ceiling is reached.

import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { FakeDb, createFakeClient } from "./fake-supabase";
import type { Sess } from "../lib/db/session";
import type { WorkspaceRow } from "../lib/db/types";
import type { SupabaseClient } from "@supabase/supabase-js";

const TEST_USER = { id: "test-user-uuid", email: "test@example.com" };

// The Supabase module is mocked BEFORE any code under test is imported,
// so requireSess / db() / adminDb() all hit the in-memory fake.
let currentFake: unknown = createFakeClient(new FakeDb(), TEST_USER);
mock.module("../lib/supabase/server.ts", {
  exports: {
    createServerSupabaseClient: async () => currentFake,
    createServiceSupabaseClient: () => currentFake,
  },
});

const { pushCaptures } = await import("../lib/actions/sync");
const { saveJob } = await import("../lib/actions/jobs");
const { runEstimateChecks, runOverrunCheck } = await import("../lib/advisor/checks");
const { getAdvisorUsage, AdvisorLimitError } = await import("../lib/advisor/usage");
const { currentMonthPrefix } = await import("../lib/db/helpers");

interface World {
  db: FakeDb;
  fake: unknown;
  sess: Sess;
  customerId: number;
}

function freshWorld(): World {
  const db = new FakeDb();
  const fake = createFakeClient(db, TEST_USER);
  currentFake = fake;
  db.seed("accounts", { id: TEST_USER.id, display_name: "Test Owner" });
  const ws = db.seed("workspaces", {
    id: 1,
    business_name: "Test Co",
    trade: "Handyman",
    owner_account_id: TEST_USER.id,
    free_job_limit: 5,
    is_paid: null,
    subscription_status: null,
  });
  db.seed("memberships", {
    account_id: TEST_USER.id,
    workspace_id: 1,
    role: "office",
  });
  const customer = db.seed("customers", {
    workspace_id: 1,
    name: "Test Customer",
    phone: "",
    email: "",
    address: "",
    notes: "",
  });
  const sess: Sess = {
    wsId: 1,
    accountId: TEST_USER.id,
    actorName: "Test Owner",
    role: "office",
    isOwner: true,
    workspace: ws as unknown as WorkspaceRow,
  };
  return { db, fake, sess, customerId: customer.id as number };
}

function jobCaptures(customerId: number, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    clientId: `job-${i + 1}`,
    kind: "job" as const,
    payload: {
      clientRef: `job-${i + 1}`,
      customerId,
      title: `Job ${i + 1}`,
      description: "",
      address: "",
      scheduledDate: null,
    },
  }));
}

test("offline: six queued jobs on a free account — five apply, sixth refused", async () => {
  const { db, customerId } = freshWorld();
  const captures = jobCaptures(customerId, 6);

  const { results } = await pushCaptures({ captures });
  assert.equal(results.length, 6);
  assert.deepEqual(
    results.slice(0, 5).map((r) => r.status),
    ["applied", "applied", "applied", "applied", "applied"],
  );
  assert.equal(results[5].status, "failed");
  assert.match(results[5].error ?? "", /5 of 5 free jobs/);
  assert.equal(db.rows("jobs").length, 5);

  // Retry: the five applied ones skip, the refused one stays refused.
  const retry = await pushCaptures({ captures });
  assert.equal(retry.results.filter((r) => r.status === "skipped").length, 5);
  assert.equal(retry.results[5].status, "failed");
  assert.match(retry.results[5].error ?? "", /5 of 5 free jobs/);

  // Upgrade the workspace: the queued sixth job now applies, exactly once.
  (db.rows("workspaces")[0] as Record<string, unknown>).is_paid = true;
  const afterUpgrade = await pushCaptures({ captures: [captures[5]] });
  assert.equal(afterUpgrade.results[0].status, "applied");
  assert.equal(db.rows("jobs").length, 6);
});

test("online: saveJob still refuses the sixth job in the month", async () => {
  const { db, customerId } = freshWorld();
  for (let i = 0; i < 5; i++) {
    db.seed("jobs", {
      workspace_id: 1,
      customer_id: customerId,
      title: `Job ${i + 1}`,
      status: "lead",
      created_at: new Date().toISOString(),
    });
  }
  await assert.rejects(
    () =>
      saveJob({
        id: null,
        customerId,
        title: "One more",
        description: "",
        address: "",
        scheduledDate: null,
      }),
    /5 of 5 free jobs/,
  );
  db.rows("jobs").pop(); // back to 4 used
  const { id } = await saveJob({
    id: null,
    customerId,
    title: "Fits",
    description: "",
    address: "",
    scheduledDate: null,
  });
  assert.equal(typeof id, "number");
});

test("advisor: 50 check runs recorded, 51st blocked, count survives a fresh read", async () => {
  const { db, fake, sess } = freshWorld();
  const job = db.seed("jobs", {
    workspace_id: 1,
    customer_id: 1,
    title: "Test job",
    status: "quoted",
  });
  const jobId = job.id as number;

  for (let i = 1; i <= 50; i++) {
    const raised = await runEstimateChecks(sess, jobId, i, [], 0);
    assert.equal(raised.length, 1); // missing material/labour fires
  }
  const usage = await getAdvisorUsage(fake as unknown as SupabaseClient, sess);
  assert.equal(usage.used, 50);
  assert.equal(usage.limit, 50);
  assert.equal(usage.blocked, true);

  const alertsBefore = db.rows("advisor_alerts").length;
  await assert.rejects(
    () => runEstimateChecks(sess, jobId, 51, [], 0),
    (err: unknown) =>
      err instanceof AdvisorLimitError && /used all 50/.test(err.message),
  );
  // The blocked run recorded nothing and raised no alert.
  assert.equal(db.rows("advisor_alerts").length, alertsBefore);
  assert.equal(
    (await getAdvisorUsage(fake as unknown as SupabaseClient, sess)).used,
    50,
  );

  // "Restart": a brand-new client over the same stored rows still sees 50.
  const freshClient = createFakeClient(db, TEST_USER);
  const again = await getAdvisorUsage(freshClient as unknown as SupabaseClient, sess);
  assert.equal(again.used, 50);
  assert.equal(again.blocked, true);
});

test("advisor: dashboard re-checks neither consume the budget nor run when blocked", async () => {
  const { db, fake, sess } = freshWorld();
  const job = db.seed("jobs", {
    workspace_id: 1,
    customer_id: 1,
    title: "Test job",
    status: "quoted",
  });
  const jobId = job.id as number;

  for (let i = 0; i < 3; i++) {
    assert.equal(await runOverrunCheck(sess, jobId, { recordUse: false }), null);
  }
  assert.equal(
    (await getAdvisorUsage(fake as unknown as SupabaseClient, sess)).used,
    0,
  );

  // Fill the budget directly, then the re-check skips and the event path refuses.
  db.seed("advisor_usage_monthly", {
    workspace_id: 1,
    month: currentMonthPrefix(),
    check_runs: 50,
    ceiling: 50,
  });
  assert.equal(await runOverrunCheck(sess, jobId, { recordUse: false }), null);
  assert.equal(
    (await getAdvisorUsage(fake as unknown as SupabaseClient, sess)).used,
    50,
  );
  await assert.rejects(
    () => runOverrunCheck(sess, jobId),
    (err: unknown) =>
      err instanceof AdvisorLimitError && /used all 50/.test(err.message),
  );
});

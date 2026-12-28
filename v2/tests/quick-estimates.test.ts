// Quick Estimate (Rob, Dec 28, 2026): estimate-first for BOTH office
// and field. Creator + office visibility, office-only approval, cap
// 25 open drafts, draft does not count against free jobs, conversion
// counts and moves lines/photos/notes to a job assigned to creator.
//
//   npm test   (from the v2 directory)

import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FakeDb, createFakeClient } from "./fake-supabase";

const OFFICE = { id: "office-uuid", email: "office@example.com" };
const FIELD = { id: "field-uuid", email: "field@example.com" };
const FIELD2 = { id: "field2-uuid", email: "field2@example.com" };

let currentFake: unknown = createFakeClient(new FakeDb(), OFFICE);
mock.module("../lib/supabase/server.ts", {
  exports: {
    createServerSupabaseClient: async () => currentFake,
    createServiceSupabaseClient: () => currentFake,
  },
});

const qe = await import("../lib/actions/quick-estimates");
const core = await import("../lib/quick-estimate-core");
const { countJobsThisMonth } = await import("../lib/db/helpers");

function freshWorld(opts: { freeJobLimit?: number } = {}) {
  const db = new FakeDb();
  db.seed("accounts", { id: OFFICE.id, display_name: "Office Olga" });
  db.seed("accounts", { id: FIELD.id, display_name: "Field Fred" });
  db.seed("accounts", { id: FIELD2.id, display_name: "Field Fran" });
  db.seed("workspaces", {
    id: 1,
    business_name: "Test Co",
    trade: "Handyman",
    owner_account_id: OFFICE.id,
    free_job_limit: opts.freeJobLimit ?? 4,
    is_paid: null,
    subscription_status: null,
    trial_started_at: null,
    trial_ends_at: null,
    storage_used_bytes: 0,
  });
  db.seed("memberships", { account_id: OFFICE.id, workspace_id: 1, role: "office" });
  db.seed("memberships", { account_id: FIELD.id, workspace_id: 1, role: "field" });
  db.seed("memberships", { account_id: FIELD2.id, workspace_id: 1, role: "field" });
  const as = (user: typeof OFFICE) => {
    currentFake = createFakeClient(db, user);
  };
  as(OFFICE);
  return { db, as };
}

const blank = {
  customerName: "",
  customerPhone: "",
  address: "",
  title: "",
  description: "",
};

test("core rules: both roles create, creator+office see, office approves, cap 25", () => {
  assert.equal(core.canCreateQuickEstimate("office"), true);
  assert.equal(core.canCreateQuickEstimate("field"), true);
  const est = { creator_account_id: FIELD.id };
  assert.equal(core.canSeeQuickEstimate("field", FIELD.id, est), true);
  assert.equal(core.canSeeQuickEstimate("field", FIELD2.id, est), false);
  assert.equal(core.canSeeQuickEstimate("office", OFFICE.id, est), true);
  assert.equal(core.canApproveQuickLines("field"), false);
  assert.equal(core.canApproveQuickLines("office"), true);
  assert.equal(core.quickEstimateCapReached(24), false);
  assert.equal(core.quickEstimateCapReached(25), true);
});

test("field and office both start a quick estimate with no customer/job", async () => {
  const { db, as } = freshWorld();
  as(FIELD);
  const f = await qe.createQuickEstimate({ ...blank, title: "Fan install" });
  assert.equal(f.ok, true);
  as(OFFICE);
  const o = await qe.createQuickEstimate(blank);
  assert.equal(o.ok, true);
  assert.equal(db.rows("jobs").length, 0);
  assert.equal(db.rows("customers").length, 0);
  assert.equal(db.rows("quick_estimates").length, 2);
});

test("visibility: other field member cannot list or open; office can", async () => {
  const { as } = freshWorld();
  as(FIELD);
  const created = await qe.createQuickEstimate({ ...blank, title: "Fred's bid" });
  assert.ok(created.id);
  await qe.saveQuickLineItem({
    id: null,
    quickEstimateId: created.id,
    description: "Labor",
    qty: 2,
    unitPriceCents: 9500,
    kind: "labor",
  });
  as(FIELD2);
  const list = await qe.listQuickEstimates();
  assert.equal(list.estimates.length, 0);
  await assert.rejects(
    () => qe.getQuickEstimate({ quickEstimateId: created.id as number }),
    /not found/i,
  );
  as(OFFICE);
  const officeList = await qe.listQuickEstimates();
  assert.equal(officeList.estimates.length, 1);
  assert.equal(officeList.estimates[0].totalCents, 19000);
  const detail = await qe.getQuickEstimate({ quickEstimateId: created.id });
  assert.equal(detail.lineItems[0].unitPriceCents, 9500);
  // Creator sees own draft prices too.
  as(FIELD);
  const own = await qe.getQuickEstimate({ quickEstimateId: created.id });
  assert.equal(own.totalCents, 19000);
  assert.equal(own.lineItems[0].status, "draft");
});

test("approval is office-only even for the creator; office creator can approve own", async () => {
  const { as } = freshWorld();
  as(FIELD);
  const f = await qe.createQuickEstimate(blank);
  assert.ok(f.id);
  await qe.saveQuickLineItem({
    id: null,
    quickEstimateId: f.id,
    description: "Labor",
    qty: 1,
    unitPriceCents: 10000,
    kind: "labor",
  });
  await assert.rejects(
    () => qe.approveQuickLineItems({ quickEstimateId: f.id as number, lineItemId: null }),
    /office/i,
  );
  as(OFFICE);
  const approved = await qe.approveQuickLineItems({
    quickEstimateId: f.id,
    lineItemId: null,
  });
  assert.equal(approved.approved, 1);
  // Office out on an estimate: creates and approves their own.
  const o = await qe.createQuickEstimate(blank);
  assert.ok(o.id);
  await qe.saveQuickLineItem({
    id: null,
    quickEstimateId: o.id,
    description: "Bid labor",
    qty: 1,
    unitPriceCents: 20000,
    kind: "labor",
  });
  const ownApproved = await qe.approveQuickLineItems({
    quickEstimateId: o.id,
    lineItemId: null,
  });
  assert.equal(ownApproved.approved, 1);
});

test("cap: 25 open drafts workspace-wide blocks the 26th", async () => {
  const { db, as } = freshWorld();
  for (let i = 0; i < 25; i++) {
    db.seed("quick_estimates", {
      workspace_id: 1,
      creator_account_id: FIELD.id,
      creator_name: "Field Fred",
      status: "draft",
      customer_name: "",
      customer_phone: "",
      address: "",
      title: `Draft ${i}`,
      description: "",
      converted_customer_id: null,
      converted_job_id: null,
    });
  }
  as(OFFICE);
  const blocked = await qe.createQuickEstimate(blank);
  assert.equal(blocked.ok, false);
  assert.match(blocked.error ?? "", /25 open/);
});

test("draft does not count free jobs; conversion counts, moves children, assigns creator", async () => {
  const { db, as } = freshWorld({ freeJobLimit: 1 });
  as(FIELD);
  const created = await qe.createQuickEstimate({
    customerName: "Sam Homeowner",
    customerPhone: "555-0100",
    address: "1 Main St",
    title: "Fan install",
    description: "Replace fan",
  });
  assert.ok(created.id);
  await qe.saveQuickLineItem({
    id: null,
    quickEstimateId: created.id,
    description: "Labor",
    qty: 2,
    unitPriceCents: 9500,
    kind: "labor",
  });
  db.seed("photos", {
    workspace_id: 1,
    job_id: null,
    quick_estimate_id: created.id,
    blob_key: "1/quick-1/a.jpg",
    storage_provider: "supabase",
    kind: "site",
    caption: "",
    size_bytes: 10,
  });
  db.seed("voice_notes", {
    workspace_id: 1,
    job_id: null,
    quick_estimate_id: created.id,
    transcript: "two hours labor",
    member_name: "Field Fred",
  });
  const client = currentFake as never;
  assert.equal(await countJobsThisMonth(client, 1), 0);

  const converted = await qe.convertQuickEstimate({
    quickEstimateId: created.id,
    customerId: null,
    customerName: "Sam Homeowner",
    customerPhone: "555-0100",
    address: "1 Main St",
    title: "Fan install",
  });
  assert.equal(converted.ok, true);
  assert.ok(converted.jobId);
  assert.equal(await countJobsThisMonth(client, 1), 1);
  const job = db.rows("jobs")[0];
  assert.equal(job.assigned_account_id, FIELD.id);
  assert.equal(job.customer_id, converted.customerId);
  for (const table of ["line_items", "photos", "voice_notes"]) {
    const row = db.rows(table)[0];
    assert.equal(row.job_id, converted.jobId, table);
    assert.equal(row.quick_estimate_id, null, table);
  }
  assert.equal(db.rows("quick_estimates")[0].status, "converted");

  // Free limit now used: a second conversion is refused, draft kept.
  const second = await qe.createQuickEstimate({
    ...blank,
    customerName: "Pat",
    title: "Second bid",
  });
  assert.ok(second.id);
  const refused = await qe.convertQuickEstimate({
    quickEstimateId: second.id,
    customerId: null,
    customerName: "Pat",
    customerPhone: "",
    address: "",
    title: "Second bid",
  });
  assert.equal(refused.ok, false);
  assert.match(refused.error ?? "", /free jobs/i);
  assert.equal(
    db.rows("quick_estimates").find((r) => r.id === second.id)?.status,
    "draft",
  );
});

test("conversion reuses an existing customer by phone; name required", async () => {
  const { db, as } = freshWorld();
  db.seed("customers", {
    workspace_id: 1,
    name: "Sam Homeowner",
    phone: "555-0100",
    email: "",
    address: "1 Main St",
    notes: "",
  });
  as(OFFICE);
  const noName = await qe.createQuickEstimate(blank);
  assert.ok(noName.id);
  const refused = await qe.convertQuickEstimate({
    quickEstimateId: noName.id,
    customerId: null,
    customerName: "",
    customerPhone: "",
    address: "",
    title: "",
  });
  assert.equal(refused.ok, false);
  assert.match(refused.error ?? "", /customer name/i);

  const created = await qe.createQuickEstimate({
    ...blank,
    customerName: "Sam H.",
    customerPhone: "555-0100",
    title: "Fan",
  });
  assert.ok(created.id);
  const converted = await qe.convertQuickEstimate({
    quickEstimateId: created.id,
    customerId: null,
    customerName: "Sam H.",
    customerPhone: "555-0100",
    address: "",
    title: "Fan",
  });
  assert.equal(converted.ok, true);
  assert.equal(db.rows("customers").length, 1);
  assert.equal(converted.customerId, db.rows("customers")[0].id);
});

test("discard removes children and frees the draft slot", async () => {
  const { db, as } = freshWorld();
  as(FIELD);
  const created = await qe.createQuickEstimate(blank);
  assert.ok(created.id);
  await qe.saveQuickLineItem({
    id: null,
    quickEstimateId: created.id,
    description: "Labor",
    qty: 1,
    unitPriceCents: 5000,
    kind: "labor",
  });
  await qe.discardQuickEstimate({ quickEstimateId: created.id });
  assert.equal(db.rows("line_items").length, 0);
  assert.equal(db.rows("quick_estimates")[0].status, "discarded");
  const list = await qe.listQuickEstimates();
  assert.equal(list.estimates.length, 0);
});

test("migration 0018: RLS creator+office, one-parent checks, cap, transactional RPC", () => {
  const sql = readFileSync(
    join(process.cwd(), "supabase/migrations/0018_quick_estimates.sql"),
    "utf8",
  );
  assert.match(sql, /create table if not exists public\.quick_estimates/);
  assert.match(sql, /creator_account_id = auth\.uid\(\)/);
  assert.match(sql, /current_role"\(\) = 'office'/);
  assert.match(sql, /line_items_one_parent/);
  assert.match(sql, /photos_one_parent/);
  assert.match(sql, /voice_notes_one_parent/);
  assert.match(sql, /open_count >= 25/);
  assert.match(sql, /create or replace function public\.convert_quick_estimate/);
  assert.match(sql, /assigned_account_id/);
  assert.match(sql, /q\.creator_account_id/);
  assert.match(sql, /revoke all on function public\.convert_quick_estimate/);
  assert.match(sql, /to service_role/);
  // Field quick lines keep draft price; job lines still zeroed.
  assert.match(sql, /if new\.quick_estimate_id is null then\s+new\.unit_price_cents := 0/);
});

// Role money-gating + invoice-status tests (Phase 0 defects, 2026-12-15).
//
// 1. Field role: dashboard / job list / job detail / price book /
//    Advisor alerts carry NO money figures to a field login — board
//    zeroed, unpaid + ledger withheld, prices/costs zeroed, invoices,
//    frozen documents and customer texts withheld, history details
//    scrubbed of dollar amounts. Office payloads keep real figures.
// 2. Invoices are born "sent" (creating = issuing): status, issued
//    date, frozen copy, ledger and Money totals agree; there is no
//    move back to draft, paid is derived from payments, and a refund
//    reopens a paid invoice as sent. Legacy draft rows count as owed
//    so the unpaid list and still-owed total always agree.
//
//   npm test   (from the v2 directory)

import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FakeDb, createFakeClient } from "./fake-supabase";

const TEST_USER = { id: "test-user-uuid", email: "test@example.com" };

let currentFake: unknown = createFakeClient(new FakeDb(), TEST_USER);
mock.module("../lib/supabase/server.ts", {
  exports: {
    createServerSupabaseClient: async () => currentFake,
    createServiceSupabaseClient: () => currentFake,
  },
});

const { getDashboard } = await import("../lib/actions/dashboard");
const { listJobs, getJob } = await import("../lib/actions/jobs");
const { getPriceBook } = await import("../lib/actions/prices");
const { listAdvisorAlerts, answerAdvisorAlert } = await import(
  "../lib/actions/advisor"
);
const { createInvoice, updateInvoiceStatus, recordPayment, recordRefund } =
  await import("../lib/actions/money");
const { draftClientUpdate } = await import("../lib/actions/texts");
const { saveLineItem } = await import("../lib/actions/items");
const { currentMonthPrefix } = await import("../lib/db/helpers");
const { redactMoneyText } = await import("../lib/money");

/** A workspace with real money on it, signed in as the given role. */
function freshWorld(role: "field" | "office") {
  const db = new FakeDb();
  currentFake = createFakeClient(db, TEST_USER);
  db.seed("accounts", { id: TEST_USER.id, display_name: "Test Member" });
  db.seed("workspaces", {
    id: 1,
    business_name: "Test Co",
    trade: "Handyman",
    owner_account_id: role === "office" ? TEST_USER.id : "someone-else",
    free_job_limit: 5,
    is_paid: null,
    subscription_status: null,
  });
  db.seed("memberships", {
    account_id: TEST_USER.id,
    workspace_id: 1,
    role,
  });
  // Keep the dashboard deterministic (no Advisor feed side effects).
  db.seed("advisor_business_preferences", {
    workspace_id: 1,
    advisor_enabled: false,
  });
  const customer = db.seed("customers", {
    workspace_id: 1,
    name: "Test Customer",
    phone: "555-0100",
    email: "",
    address: "",
    notes: "",
  });
  const job = db.seed("jobs", {
    workspace_id: 1,
    customer_id: customer.id,
    title: "Bathroom fan",
    description: "",
    address: "1 Main St",
    status: "done",
    scheduled_date: null,
    archived_at: null,
  });
  db.seed("line_items", {
    workspace_id: 1,
    job_id: job.id,
    description: "Replace fan",
    qty: 2,
    unit_price_cents: 25000,
    kind: "labor",
    source: "manual",
    status: "approved",
    price_book_version: null,
  });
  const draftItem = db.seed("line_items", {
    workspace_id: 1,
    job_id: job.id,
    description: "Patch drywall",
    qty: 1,
    unit_price_cents: 12000,
    kind: "labor",
    source: "voice_draft",
    status: "draft",
    price_book_version: null,
  });
  db.seed("costs", {
    workspace_id: 1,
    job_id: job.id,
    description: "Fan unit",
    amount_cents: 8900,
    kind: "material",
  });
  const invoice = db.seed("invoices", {
    workspace_id: 1,
    job_id: job.id,
    number: "INV-1001",
    total_cents: 50000,
    status: "overdue",
    issued_date: "2026-12-01",
    due_date: "2026-12-10",
  });
  db.seed("payments", {
    workspace_id: 1,
    invoice_id: invoice.id,
    amount_cents: 20000,
    kind: "payment",
    method: "cash",
    paid_date: `${currentMonthPrefix()}-15`,
  });
  db.seed("documents", {
    workspace_id: 1,
    job_id: job.id,
    invoice_id: invoice.id,
    kind: "invoice",
    number: "INV-1001",
    lines_json: [
      { description: "Replace fan", qty: 2, unit_price_cents: 25000 },
    ],
    total_cents: 50000,
    issued_by_name: "Office",
  });
  db.seed("job_events", {
    workspace_id: 1,
    job_id: job.id,
    account_id: TEST_USER.id,
    actor_name: "Office",
    type: "payment_recorded",
    detail: "Payment of $200.00 on INV-1001 (cash)",
  });
  db.seed("client_updates", {
    workspace_id: 1,
    job_id: job.id,
    kind: "payment",
    message: "Friendly reminder: balance of $300.00",
    channel: "draft_only",
    status: "draft",
  });
  db.seed("ledger_entries", {
    workspace_id: 1,
    job_id: job.id,
    invoice_id: invoice.id,
    type: "payment_received",
    amount_cents: 20000,
    note: "Payment on INV-1001 (cash)",
  });
  const book = db.seed("price_books", {
    workspace_id: 1,
    version: 1,
    name: "Standard",
    is_active: true,
  });
  db.seed("price_book_items", {
    workspace_id: 1,
    price_book_id: book.id,
    description: "Labor",
    unit: "hr",
    unit_price_cents: 9500,
    kind: "labor",
  });
  db.seed("advisor_alerts", {
    workspace_id: 1,
    job_id: job.id,
    check_type: "low_margin",
    document_id: null,
    severity: "medium",
    state: "open",
    figures: { marginPct: 10 },
    message: "This estimate leaves about 10% after the $89.00 in costs.",
  });
  return { db, jobId: job.id as number, invoiceId: invoice.id as number, draftItemId: draftItem.id as number };
}

test("redactMoneyText strips dollar amounts", () => {
  assert.equal(
    redactMoneyText("Payment of $1,250.50 on INV-1001"),
    "Payment of — on INV-1001",
  );
  assert.equal(redactMoneyText("Stage: done → invoiced"), "Stage: done → invoiced");
});

test("field dashboard carries no money; office keeps real figures", async () => {
  freshWorld("field");
  const field = await getDashboard();
  assert.equal(field.collectedMonthCents, 0);
  assert.equal(field.outstandingCents, 0);
  assert.equal(field.profitMonthCents, 0);
  assert.deepEqual(field.unpaid, []);
  assert.deepEqual(field.ledger, []);
  assert.ok(
    field.followUps.every((f) => !f.text.includes("$")),
    "no follow-up quotes a dollar figure to field",
  );

  freshWorld("office");
  const office = await getDashboard();
  assert.equal(office.collectedMonthCents, 20000);
  assert.equal(office.outstandingCents, 30000);
  assert.equal(office.unpaid.length, 1);
  assert.equal(office.unpaid[0]?.balanceCents, 30000);
  assert.equal(office.ledger.length, 1);
});

test("field job list/detail carry no money; office keeps real figures", async () => {
  const { jobId } = freshWorld("field");
  const list = await listJobs();
  assert.equal(list.jobs[0]?.quoteCents, 0);
  assert.equal(list.jobs[0]?.costCents, 0);
  assert.equal(list.jobs[0]?.profitCents, 0);
  assert.equal(list.jobs[0]?.draftCount, 1);

  const detail = await getJob({ jobId });
  assert.ok(detail.lineItems.every((i) => i.unitPriceCents === 0));
  assert.ok(detail.costs.every((c) => c.amountCents === 0));
  assert.deepEqual(detail.invoices, []);
  assert.deepEqual(detail.documents, []);
  assert.deepEqual(detail.updates, []);
  assert.deepEqual(detail.totals, {
    quoteCents: 0,
    draftCents: 0,
    costCents: 0,
    profitCents: 0,
  });
  assert.ok(
    detail.events.every((e) => !e.detail.includes("$")),
    "history details scrubbed of dollar amounts for field",
  );
  // The work itself is still visible.
  assert.equal(detail.lineItems.length, 2);
  assert.equal(detail.costs[0]?.description, "Fan unit");

  const officeWorld = freshWorld("office");
  const office = await getJob({ jobId: officeWorld.jobId });
  assert.equal(office.totals.quoteCents, 50000);
  assert.equal(office.invoices[0]?.totalCents, 50000);
  assert.equal(office.documents[0]?.totalCents, 50000);
  assert.equal(office.updates.length, 1);
  assert.match(office.events[0]?.detail ?? "", /\$200\.00/);
});

test("field price book keeps names, zeroes prices; alerts withheld", async () => {
  freshWorld("field");
  const book = await getPriceBook();
  assert.equal(book.activeItems[0]?.description, "Labor");
  assert.equal(book.activeItems[0]?.unitPriceCents, 0);

  const alerts = await listAdvisorAlerts();
  assert.deepEqual(alerts.alerts, []);
  await assert.rejects(
    () => answerAdvisorAlert({ alertId: 1, state: "reviewed" }),
    /office/,
  );

  freshWorld("office");
  const officeBook = await getPriceBook();
  assert.equal(officeBook.activeItems[0]?.unitPriceCents, 9500);
  const officeAlerts = await listAdvisorAlerts();
  assert.equal(officeAlerts.alerts.length, 1);
});

test("field cannot draft money texts or set line-item prices", async () => {
  const { db, jobId, draftItemId } = freshWorld("field");
  await assert.rejects(
    () => draftClientUpdate({ jobId, kind: "estimate", message: "" }),
    /office/,
  );
  await assert.rejects(
    () => draftClientUpdate({ jobId, kind: "payment", message: "" }),
    /office/,
  );
  const enRoute = await draftClientUpdate({
    jobId,
    kind: "en_route",
    message: "",
  });
  assert.ok(!enRoute.message.includes("$"));

  const added = await saveLineItem({
    id: null,
    jobId,
    description: "Field-added item",
    qty: 1,
    unitPriceCents: 99900,
    kind: "material",
    status: "approved",
  });
  const addedRow = db.rows("line_items").find((r) => r.id === added.id);
  assert.equal(addedRow?.unit_price_cents, 0);
  assert.equal(addedRow?.status, "draft");

  // Editing a priced draft must not wipe the office/voice-stated price.
  await saveLineItem({
    id: draftItemId,
    jobId,
    description: "Patch drywall (2x2)",
    qty: 1,
    unitPriceCents: 0,
    kind: "labor",
    status: "draft",
  });
  const draftRow = db.rows("line_items").find((r) => r.id === draftItemId);
  assert.equal(draftRow?.unit_price_cents, 12000);
});

test("invoice is born sent; totals agree; paid derived; refund reopens", async () => {
  const { db, jobId } = freshWorld("office");
  const created = await createInvoice({ jobId, dueDate: null });
  if (!created.ok) assert.fail(created.error);
  const row = db.rows("invoices").find((r) => r.id === created.invoiceId);
  assert.equal(row?.status, "sent");
  assert.ok(row?.issued_date, "issued date set at creation");
  assert.equal(created.totalCents, 50000);
  assert.ok(
    db
      .rows("ledger_entries")
      .some((l) => l.type === "invoice_issued" && l.invoice_id === created.invoiceId),
    "ledger invoice_issued written",
  );
  assert.ok(
    db.rows("documents").some((d) => d.invoice_id === created.invoiceId),
    "frozen copy written",
  );
  assert.equal(
    db.rows("jobs").find((j) => j.id === jobId)?.status,
    "invoiced",
  );

  // Unpaid list and still-owed total agree (seeded overdue $300 owed
  // + new sent $500 owed).
  const dash = await getDashboard();
  const unpaidSum = dash.unpaid.reduce((s, u) => s + u.balanceCents, 0);
  assert.equal(dash.outstandingCents, unpaidSum);
  assert.equal(dash.outstandingCents, 80000);

  // No way back to draft.
  await assert.rejects(
    // @ts-expect-error draft is not an allowed status any more
    () => updateInvoiceStatus({ invoiceId: created.invoiceId, status: "draft" }),
  );

  // Partial payment keeps sent; full payment derives paid; a paid
  // invoice can't be moved by hand; refund reopens it as sent.
  const partial = await recordPayment({
    invoiceId: created.invoiceId,
    amountCents: 20000,
    method: "cash",
    paidDate: `${currentMonthPrefix()}-15`,
  });
  assert.equal(partial.invoiceStatus, "sent");
  const full = await recordPayment({
    invoiceId: created.invoiceId,
    amountCents: 30000,
    method: "cash",
    paidDate: `${currentMonthPrefix()}-15`,
  });
  assert.equal(full.invoiceStatus, "paid");
  await assert.rejects(
    () => updateInvoiceStatus({ invoiceId: created.invoiceId, status: "sent" }),
    /paid/,
  );
  const refund = await recordRefund({
    invoiceId: created.invoiceId,
    amountCents: 10000,
    method: "cash",
    note: "",
  });
  assert.equal(refund.invoiceStatus, "sent");
  assert.equal(refund.balanceCents, 10000);
});

test("legacy draft invoice counts as owed so Money totals agree", async () => {
  const { db, jobId } = freshWorld("office");
  db.seed("invoices", {
    workspace_id: 1,
    job_id: jobId,
    number: "INV-0999",
    total_cents: 12300,
    status: "draft",
    issued_date: "2026-12-02",
    due_date: null,
  });
  const dash = await getDashboard();
  const unpaidSum = dash.unpaid.reduce((s, u) => s + u.balanceCents, 0);
  assert.equal(dash.outstandingCents, unpaidSum);
  assert.equal(dash.outstandingCents, 30000 + 12300);
});

// Chris, Dec 26, 2026: "unable to add any values for an invoice
// until subscription ends/billing finalized". Root cause was UX,
// not a billing gate: invoice values only came from approved
// estimate items and the Create button sat disabled at $0 with no
// way to add a value from the invoice card. These lock in: every
// plan can invoice, $0 returns plain next steps (never throws),
// and the invoice card itself can add values.
test("invoicing is not billing-gated: free, trial, paid, past-due all invoice", async () => {
  const variants: Record<string, Record<string, unknown>> = {
    free: { is_paid: null, subscription_status: null, trial_started_at: null, trial_ends_at: null },
    trial: {
      is_paid: null,
      subscription_status: null,
      trial_started_at: new Date().toISOString(),
      trial_ends_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    },
    trialEnded: {
      is_paid: null,
      subscription_status: null,
      trial_started_at: new Date(Date.now() - 90 * 86_400_000).toISOString(),
      trial_ends_at: new Date(Date.now() - 30 * 86_400_000).toISOString(),
    },
    active: { is_paid: true, subscription_status: "active" },
    pastDue: { is_paid: null, subscription_status: "past_due" },
  };
  for (const [name, fields] of Object.entries(variants)) {
    const { db, jobId } = freshWorld("office");
    Object.assign(db.rows("workspaces")[0] as Record<string, unknown>, fields);
    const created = await createInvoice({ jobId, dueDate: null });
    assert.equal(created.ok, true, `${name} workspace can invoice`);
    if (created.ok) assert.equal(created.totalCents, 50000);
  }
});

test("createInvoice at $0 returns plain next steps instead of throwing", async () => {
  // Draft-only: the fix is approve (with a price) or add a value here.
  const draftWorld = freshWorld("office");
  for (const item of draftWorld.db.rows("line_items")) {
    if (item.status === "approved") item.status = "draft";
  }
  const draftRefusal = await createInvoice({ jobId: draftWorld.jobId, dueDate: null });
  assert.equal(draftRefusal.ok, false);
  if (!draftRefusal.ok) {
    assert.match(draftRefusal.error, /draft item/);
    assert.match(draftRefusal.error, /Approve/);
    assert.match(draftRefusal.error, /isn't blocking/);
  }

  // Approved but $0-priced.
  const zeroWorld = freshWorld("office");
  for (const item of zeroWorld.db.rows("line_items")) {
    if (item.status === "approved") item.unit_price_cents = 0;
    if (item.status === "draft") item.status = "approved";
    if (item.status === "approved") item.unit_price_cents = 0;
  }
  const zeroRefusal = await createInvoice({ jobId: zeroWorld.jobId, dueDate: null });
  assert.equal(zeroRefusal.ok, false);
  if (!zeroRefusal.ok) assert.match(zeroRefusal.error, /\$0/);

  // No items at all.
  const emptyWorld = freshWorld("office");
  emptyWorld.db.rows("line_items").length = 0;
  const emptyRefusal = await createInvoice({ jobId: emptyWorld.jobId, dueDate: null });
  assert.equal(emptyRefusal.ok, false);
  if (!emptyRefusal.ok) {
    assert.match(emptyRefusal.error, /Add invoice values/);
    assert.match(emptyRefusal.error, /every plan/);
  }
  // None of the refusals created an invoice row beyond the seed.
  assert.equal(emptyWorld.db.rows("invoices").length, 1);
});

test("invoice card can add values and explains the $0 state (source)", () => {
  const src = readFileSync(
    join(import.meta.dirname, "..", "components", "job-detail.tsx"),
    "utf8",
  );
  assert.match(src, /Add invoice values/);
  assert.match(src, /doesn&apos;t block invoicing/);
  assert.match(src, /Not ready to invoice yet/);
  assert.match(src, /Approve draft items in Estimate/);
  // No silently disabled dead-end button at $0 any more.
  assert.doesNotMatch(src, /disabled=\{busy \|\| data\.totals\.quoteCents <= 0\}/);
  const money = readFileSync(
    join(import.meta.dirname, "..", "lib", "actions", "money.ts"),
    "utf8",
  );
  assert.match(money, /Billing never gates invoicing/);
  assert.doesNotMatch(money, /workspaceIsPaid|assertFreeJobLimit/);
});

test("field sees own + unassigned jobs, never another crew member's", async () => {
  const { db } = freshWorld("field");
  const cust = db.rows("customers")[0];
  const mine = db.seed("jobs", {
    workspace_id: 1, customer_id: cust.id, title: "Mine", description: "",
    address: "", status: "scheduled", scheduled_date: null, archived_at: null,
    assigned_account_id: TEST_USER.id,
  });
  const theirs = db.seed("jobs", {
    workspace_id: 1, customer_id: cust.id, title: "Theirs", description: "",
    address: "", status: "scheduled", scheduled_date: null, archived_at: null,
    assigned_account_id: "another-crew-member",
  });
  const titles = (await listJobs()).jobs.map((j) => j.title);
  assert.ok(titles.includes("Bathroom fan"), "unassigned visible");
  assert.ok(titles.includes("Mine"), "own assigned visible");
  assert.ok(!titles.includes("Theirs"), "assigned to other hidden");
  await getJob({ jobId: mine.id as number });
  await assert.rejects(() => getJob({ jobId: theirs.id as number }), /assigned to someone else/);
  await assert.rejects(
    () => saveLineItem({ id: null, jobId: theirs.id as number, description: "Sneak", qty: 1, unitPriceCents: 0, kind: "labor", status: "draft" }),
    /assigned to someone else/,
  );
  const dash = await getDashboard();
  assert.ok(dash.followUps.every((f) => f.jobId !== theirs.id));
  const officeWorld = freshWorld("office");
  const ocust = officeWorld.db.rows("customers")[0];
  officeWorld.db.seed("jobs", {
    workspace_id: 1, customer_id: ocust.id, title: "Theirs", description: "",
    address: "", status: "scheduled", scheduled_date: null, archived_at: null,
    assigned_account_id: "another-crew-member",
  });
  assert.ok((await listJobs()).jobs.map((j) => j.title).includes("Theirs"));
});

// Solo unified flow (Rob, Dec 31, 2026): Just me is its own layout,
// no Office/Field toggle, one 5-step Getting Started checklist,
// Today home with plain stages, Review & send on the job page.
// Team/field visibility rules unchanged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SIZE_OPTIONS } from "../lib/features";
import {
  appLayout,
  gettingStartedDone,
  gettingStartedKeys,
  soloStageFilter,
  soloStageRows,
} from "../lib/solo-flow";

const root = join(import.meta.dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

test("layout: Just me solo, crew choices team, teammate transforms", () => {
  assert.equal(appLayout({ businessSize: "solo", memberCount: 1 }), "solo");
  assert.equal(appLayout({ businessSize: null, memberCount: 1 }), "solo");
  assert.equal(appLayout({ businessSize: "small_team", memberCount: 1 }), "team");
  assert.equal(appLayout({ businessSize: "company", memberCount: 1 }), "team");
  // Existing Solo user adds a teammate: team layout, same data.
  assert.equal(appLayout({ businessSize: "solo", memberCount: 2 }), "team");
});

test("setup wizard wording: Just me / Me + crew / Office + crew", () => {
  assert.deepEqual(
    SIZE_OPTIONS.map((o) => o.label),
    ["Just me", "Me + crew", "Office + crew"],
  );
  const onb = read("components/onboarding.tsx");
  assert.ok(onb.includes("Who uses the app?"));
  assert.ok(onb.includes("Service ZIP"));
  assert.ok(onb.includes("serviceZip"));
});

test("one Getting Started: five steps, team adds invite only", () => {
  assert.deepEqual(gettingStartedKeys(false), [
    "business",
    "prices",
    "estimate",
    "send",
    "invoice",
  ]);
  assert.deepEqual(gettingStartedKeys(true), [
    "business",
    "teammate",
    "prices",
    "estimate",
    "send",
    "invoice",
  ]);
});

test("checklist done state derives from real signals", () => {
  const fresh = gettingStartedDone({
    businessName: "Smith Handyman",
    trade: "Handyman",
    memberCount: 1,
    guidedSetupCompleted: false,
    jobs: [],
    hasInvoice: false,
  });
  assert.deepEqual(fresh, {
    business: true,
    teammate: false,
    prices: false,
    estimate: false,
    send: false,
    invoice: false,
  });
  const working = gettingStartedDone({
    businessName: "Smith Handyman",
    trade: "Handyman",
    memberCount: 1,
    guidedSetupCompleted: true,
    jobs: [{ status: "invoiced", quoteCents: 50000, draftCount: 0 }],
    hasInvoice: false,
  });
  assert.equal(working.prices, true);
  assert.equal(working.estimate, true);
  assert.equal(working.send, true);
  assert.equal(working.invoice, true);
});

test("solo stages group statuses into the six plain stages", () => {
  const rows = soloStageRows([
    { status: "lead", archived: false, quoteCents: 10000 },
    { status: "quoted", archived: false, quoteCents: 20000 },
    { status: "scheduled", archived: false, quoteCents: 30000 },
    { status: "done", archived: false, quoteCents: 40000 },
    { status: "invoiced", archived: false, quoteCents: 50000 },
    { status: "paid", archived: true, quoteCents: 60000 },
  ]);
  assert.deepEqual(
    rows.map((r) => [r.label, r.count, r.valueCents]),
    [
      ["Lead", 1, 10000],
      ["Estimate sent", 1, 20000],
      ["Won", 1, 30000],
      ["Invoice", 2, 90000],
    ],
  );
  assert.equal(soloStageFilter("estimate_sent"), "quoted");
  assert.equal(soloStageFilter("won"), "scheduled");
});

test("no Office/Field toggle remains; Solo Today + bottom nav wired", () => {
  const jobs = read("components/jobs.tsx");
  assert.ok(!jobs.includes("Office view"));
  assert.ok(!jobs.includes("Field view"));
  assert.ok(!jobs.includes("cc-solo-view"));
  assert.ok(jobs.includes("Today"));
  assert.ok(jobs.includes("Start estimate — photo, talk, or type"));
  assert.ok(jobs.includes("gettingStartedKeys(teamEnabled)"));
  const shell = read("components/shell.tsx");
  for (const label of ["Today", "Jobs", "Money", "More"]) {
    assert.ok(shell.includes(`>\n              ${label}`) || shell.includes(label), label);
  }
  assert.ok(shell.includes("cc-nav"));
  assert.ok(shell.includes("isSolo"));
});

test("solo job page: Review & send, check prices, merged photos & notes", () => {
  const detail = read("components/job-detail.tsx");
  assert.ok(detail.includes("Review & send"));
  assert.ok(detail.includes("Check these prices"));
  assert.ok(detail.includes("Photos & notes"));
  assert.ok(detail.includes("Invoice & payment"));
  assert.ok(detail.includes("reviewAndSend"));
  // Team wording/behavior still present for crew workspaces.
  assert.ok(detail.includes("Draft items — office review"));
  assert.ok(detail.includes("Issue estimate"));
});

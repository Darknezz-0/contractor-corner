// Guided Advisor setup + Advisor line dedupe (Rob, Dec 29, 2026).
// Markup internal only, material suggested ranges only, no double
// markup, seed merge dedupe, duplicate lines merge/flag, scope warnings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const guided = await import("../lib/advisor/guided-setup");
const dedupe = await import("../lib/advisor/dedupe");
const model = await import("../lib/advisor/model");

test("markup defaults 20, clamps, ZIP optional but validated", () => {
  assert.equal(guided.DEFAULT_MARKUP_PERCENT, 20);
  assert.equal(guided.clampMarkupPercent(20), 20);
  assert.equal(guided.clampMarkupPercent(-5), 0);
  assert.equal(guided.clampMarkupPercent(999), 200);
  assert.equal(guided.clampMarkupPercent("x"), 20);
  assert.equal(guided.validServiceZip(""), true);
  assert.equal(guided.validServiceZip("64106"), true);
  assert.equal(guided.validServiceZip("64106-1234"), true);
  assert.equal(guided.validServiceZip("6410"), false);
});

test("markup applies to suggested material only, never labor/other", () => {
  assert.deepEqual(
    guided.applyMarkupToSuggestedRange("material", 10000, 10000, 20),
    { lowCents: 12000, highCents: 12000 },
  );
  assert.deepEqual(
    guided.applyMarkupToSuggestedRange("labor", 10000, 15000, 20),
    { lowCents: 10000, highCents: 15000 },
  );
  assert.deepEqual(
    guided.applyMarkupToSuggestedRange("other", 10000, 15000, 50),
    { lowCents: 10000, highCents: 15000 },
  );
});

test("example estimate folds markup into sample materials, flagged", () => {
  const ex = guided.buildExampleEstimate(["handyman"], 20);
  const sample = ex.lines[ex.lines.length - 1];
  assert.equal(sample.unitPriceCents, 12000);
  assert.match(sample.flagged, /markup stays internal/);
  assert.ok(ex.totalCents > 12000);
  assert.match(guided.LOCATION_CAVEAT, /not live supplier prices/);
});

test("seed merge dedupes by description, never overwrites", () => {
  const all = guided.starterItemsForTypes(["handyman", "plumbing"]);
  const descriptions = all.map((i) => i.description);
  assert.equal(new Set(descriptions).size, descriptions.length);
  const missing = guided.missingStarterItems(
    ["handyman"],
    ["Labor — general repair", "Trip / service call fee"],
  );
  assert.ok(!missing.some((i) => i.description === "Labor — general repair"));
  assert.ok(missing.length > 0);
});

test("duplicate dielectric/ball/angle lines merge quantities", () => {
  const items = [
    { description: "Dielectric union", qty: 2, unitPriceCents: null, kind: "material" as const, suggestedLowCents: 1000, suggestedHighCents: 2000, priceConfidence: "medium" as const, priceBasis: "typical" },
    { description: "Dielectric unions", qty: 2, unitPriceCents: null, kind: "material" as const, suggestedLowCents: 1000, suggestedHighCents: 2000, priceConfidence: "low" as const, priceBasis: "typical" },
    { description: "Replace ball valves", qty: 3, unitPriceCents: 2500, kind: "material" as const },
    { description: "Ball valve", qty: 1, unitPriceCents: 2500, kind: "material" as const },
    { description: "Angle stop valves", qty: 4, unitPriceCents: null, kind: "material" as const },
    { description: "Angle stops", qty: 2, unitPriceCents: null, kind: "material" as const },
  ];
  const r = dedupe.dedupeAdvisorItems(items);
  assert.equal(r.items.length, 3);
  assert.equal(r.merged, 3);
  assert.equal(r.items[0].qty, 4);
  assert.equal(r.items[0].priceConfidence, "low");
  assert.match(r.items[0].priceBasis ?? "", /Merged duplicate/);
  assert.equal(r.items[1].qty, 4);
  assert.equal(r.items[2].qty, 6);
});

test("different sizes are not duplicates; conflicting price flags both", () => {
  const sized = dedupe.dedupeAdvisorItems([
    { description: '1/2" ball valve', qty: 2, unitPriceCents: 2000, kind: "material" as const },
    { description: '3/4" ball valve', qty: 2, unitPriceCents: 2000, kind: "material" as const },
  ]);
  assert.equal(sized.items.length, 2);
  assert.equal(sized.merged, 0);

  const conflict = dedupe.dedupeAdvisorItems([
    { description: "Ball valve", qty: 2, unitPriceCents: 2000, kind: "material" as const, priceBasis: null as string | null },
    { description: "Ball valves", qty: 2, unitPriceCents: 3500, kind: "material" as const, priceBasis: null as string | null },
  ]);
  assert.equal(conflict.items.length, 2);
  assert.equal(conflict.flagged.length, 1);
  assert.match(conflict.items[0].priceBasis ?? "", /Possible duplicate/);
  assert.match(conflict.items[1].priceBasis ?? "", /Possible duplicate/);
});

test("normalized key includes unit; labor vs material stay separate", () => {
  assert.notEqual(
    dedupe.normalizedItemKey("Pipe per linear ft"),
    dedupe.normalizedItemKey("Pipe"),
  );
  const r = dedupe.dedupeAdvisorItems([
    { description: "Ball valve", qty: 1, unitPriceCents: null, kind: "material" as const },
    { description: "Ball valve", qty: 1, unitPriceCents: null, kind: "labor" as const },
  ]);
  assert.equal(r.items.length, 2);
});

test("scope warnings confirm shutoffs, walls, footage", () => {
  const w = dedupe.scopeWarnings(
    [{ description: "Replace ball valves and PEX pipe" }],
    "",
  );
  assert.ok(w.some((x) => /shutoff/i.test(x)));
  assert.ok(w.some((x) => /wall/i.test(x)));
  assert.ok(w.some((x) => /footage/i.test(x)));
});

test("sanitize merges duplicates and adds warnings", () => {
  const out = model.sanitizeExtractedItems(
    {
      items: [
        { description: "Dielectric union", qty: 2, unitPriceCents: null, kind: "material", origin: "note", suggestedLowCents: 1000, suggestedHighCents: 2000, priceConfidence: "medium", priceBasis: "typical fitting" },
        { description: "Dielectric unions", qty: 2, unitPriceCents: null, kind: "material", origin: "note", suggestedLowCents: 1000, suggestedHighCents: 2000, priceConfidence: "medium", priceBasis: "typical fitting" },
      ],
      visibleInPhoto: [],
      cannotVerify: [],
      questions: [],
    },
    "replace dielectric unions",
  );
  assert.equal(out.items.length, 1);
  assert.equal(out.items[0].qty, 4);
  assert.ok(out.questions.some((q) => /merged/i.test(q)));
});

test("guided setup is office-only and markup stripped for field", () => {
  const actions = readFileSync(
    join(process.cwd(), "lib/actions/advisor.ts"),
    "utf8",
  );
  assert.match(actions, /getGuidedAdvisorSetup[\s\S]{0,200}requireOffice/);
  assert.match(actions, /saveGuidedAdvisorSetup[\s\S]{0,300}requireOffice/);
  assert.match(actions, /role !== "office"\) business\.material_markup_percent = 20/);
  const migration = readFileSync(
    join(process.cwd(), "supabase/migrations/0020_guided_advisor_setup.sql"),
    "utf8",
  );
  assert.match(migration, /material_markup_percent integer not null default 20/);
});

const nextStep = await import("../lib/next-step");
const features = await import("../lib/features");

test("solo preset: no team, no approvals, full access labels", () => {
  const solo = features.presetForSize("solo");
  assert.equal(solo.team, false);
  assert.equal(solo.approvals, false);
  assert.equal(solo.moneyView, true);
  assert.equal(solo.priceBook, true);
  const crew = features.presetForSize("small_team");
  assert.equal(crew.team, true);
  assert.equal(crew.approvals, true);
  assert.match(features.SIZE_OPTIONS[0].label, /Just me/);
  assert.match(features.SIZE_OPTIONS[0].description, /one simple flow/i);
  assert.match(features.SIZE_OPTIONS[1].label, /Me \+ crew/);
});

test("next step priority: approvals > overdue > setup > lead > estimate", () => {
  const base = {
    role: "office" as const,
    guidedSetupCompleted: false,
    draftApproval: { count: 3, jobId: 9 },
    overdueInvoice: { jobId: 4, text: "overdue" },
    staleLead: { jobId: 2, text: "stale" },
    jobCount: 5,
    nextJob: null,
  };
  assert.equal(nextStep.primaryNextStep(base).label, "Review approvals");
  assert.equal(
    nextStep.primaryNextStep({ ...base, draftApproval: null }).label,
    "Chase overdue invoice",
  );
  assert.equal(
    nextStep.primaryNextStep({ ...base, draftApproval: null, overdueInvoice: null }).label,
    "Finish Advisor setup",
  );
  assert.equal(
    nextStep.primaryNextStep({
      ...base,
      draftApproval: null,
      overdueInvoice: null,
      guidedSetupCompleted: true,
    }).label,
    "Follow up this lead",
  );
  assert.equal(
    nextStep.primaryNextStep({
      ...base,
      draftApproval: null,
      overdueInvoice: null,
      guidedSetupCompleted: true,
      staleLead: null,
      jobCount: 0,
    }).label,
    "Start your first estimate",
  );
});

test("field next step never shows office setup or money actions", () => {
  const step = nextStep.primaryNextStep({
    role: "field",
    guidedSetupCompleted: false,
    draftApproval: { count: 2, jobId: 1 },
    overdueInvoice: { jobId: 1, text: "overdue" },
    staleLead: null,
    jobCount: 3,
    nextJob: { id: 7, title: "Deck repair", status: "scheduled" },
  });
  assert.equal(step.label, "Next job");
  assert.equal(step.href, "/jobs/7");
});

// Feature toggles + business-size presets (Dec 15, 2026).
//   npm test   (from the v2 directory)

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  presetForSize,
  resolveFeatures,
  sanitizeFeatures,
  STARTER_PRICE_BOOKS,
  tradeTemplateFor,
} from "../lib/features";

test("solo preset hides team and approvals, keeps the rest", () => {
  const f = presetForSize("solo");
  assert.equal(f.team, false);
  assert.equal(f.approvals, false);
  assert.equal(f.scheduling, true);
  assert.equal(f.priceBook, true);
  assert.equal(f.advisorAlerts, true);
  assert.equal(f.customerTexts, true);
  assert.equal(f.moneyView, true);
  assert.equal(f.offlineIndicator, true);
});

test("small team and company presets show everything", () => {
  for (const size of ["small_team", "company"] as const) {
    const f = presetForSize(size);
    assert.ok(Object.values(f).every(Boolean), size);
  }
});

test("stored toggles win over the preset; missing keys fall back", () => {
  const f = resolveFeatures(
    { team: true, scheduling: false },
    { businessSize: "solo" },
  );
  assert.equal(f.team, true); // solo default overridden
  assert.equal(f.scheduling, false);
  assert.equal(f.approvals, false); // solo preset fills the gap
  assert.equal(f.priceBook, true);
});

test("no stored features: one member gets solo, a crew gets team", () => {
  assert.equal(resolveFeatures(null, { memberCount: 1 }).team, false);
  assert.equal(resolveFeatures(null, { memberCount: 3 }).team, true);
  assert.equal(resolveFeatures(undefined).team, true);
});

test("garbage stored values are ignored, never crash", () => {
  const f = resolveFeatures(
    { team: "yes", approvals: 0, bogus: true },
    { businessSize: "nonsense", memberCount: 1 },
  );
  assert.equal(f.team, false);
  assert.equal(f.approvals, false);
  assert.equal("bogus" in f, false);
});

test("sanitize keeps only known boolean keys, complete set", () => {
  const f = sanitizeFeatures({ team: false });
  assert.equal(f.team, false);
  assert.equal(f.approvals, true);
  assert.equal(Object.keys(f).length, 8);
});

test("trade templates map common trades, general otherwise", () => {
  assert.equal(tradeTemplateFor("Handyman / home repair"), "handyman");
  assert.equal(tradeTemplateFor("Lawn care"), "lawn");
  assert.equal(tradeTemplateFor("House cleaning"), "cleaning");
  assert.equal(tradeTemplateFor("Junk removal"), "junk");
  assert.equal(tradeTemplateFor(""), "general");
  assert.equal(tradeTemplateFor("Welding"), "general");
  for (const items of Object.values(STARTER_PRICE_BOOKS)) {
    assert.ok(items.length >= 3);
    for (const i of items) {
      assert.ok(i.description.length > 0);
      assert.ok(Number.isInteger(i.unitPriceCents) && i.unitPriceCents >= 0);
    }
  }
});

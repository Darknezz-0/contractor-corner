// Underpricing check: estimate lines vs the business's own price book.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findUnderpricedLines } from "../lib/advisor/checks";

const book = [
  { description: "Ceiling fan install", unitPriceCents: 15000, kind: "labor" },
  { description: "Drywall patch", unitPriceCents: 8000, kind: "labor" },
];

test("flags a line priced below the price book with the shortfall", () => {
  const under = findUnderpricedLines(
    [{ description: "Ceiling fan install", qty: 2, unit_price_cents: 10000, kind: "labor" }],
    book,
  );
  assert.equal(under.length, 1);
  assert.equal(under[0].shortfallCents, 10000);
});

test("matches descriptions loosely and ignores at/above book", () => {
  const under = findUnderpricedLines(
    [
      { description: "ceiling-fan install!", qty: 1, unit_price_cents: 15000, kind: "labor" },
      { description: "Drywall patch", qty: 1, unit_price_cents: 9000, kind: "labor" },
      { description: "Something custom", qty: 1, unit_price_cents: 100, kind: "other" },
    ],
    book,
  );
  assert.equal(under.length, 0);
});

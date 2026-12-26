// Price-book matching tests — deterministic, no network, no model.

import { test } from "node:test";
import assert from "node:assert/strict";
import { matchPriceBook, type PriceBookEntry } from "../lib/advisor/price-match";

const book: PriceBookEntry[] = [
  { description: "Handyman labor", unit: "hour", unitPriceCents: 7500, kind: "labor" },
  { description: "Trip fee", unit: "each", unitPriceCents: 6500, kind: "other" },
  { description: "Bathroom exhaust fan", unit: "each", unitPriceCents: 14500, kind: "material" },
  { description: "Drywall patch", unit: "each", unitPriceCents: 12000, kind: "other" },
];

test("stated price always wins — no book match", () => {
  const line = { description: "Bathroom exhaust fan", qty: 1, unitPriceCents: 9999, kind: "material" as const };
  assert.equal(matchPriceBook(line, book), null);
});

test("exact description matches the book", () => {
  const line = { description: "Bathroom exhaust fan", qty: 1, unitPriceCents: null, kind: "material" as const };
  assert.equal(matchPriceBook(line, book)?.unitPriceCents, 14500);
});

test("shorter draft contained in book entry matches", () => {
  const line = { description: "Drywall patch", qty: 2, unitPriceCents: null, kind: "other" as const };
  assert.equal(matchPriceBook(line, book)?.unitPriceCents, 12000);
});

test("partial overlap does not match (conservative)", () => {
  const line = { description: "Kitchen exhaust fan", qty: 1, unitPriceCents: null, kind: "material" as const };
  assert.equal(matchPriceBook(line, book), null);
});

test("hours labour line matches hourly labor rate", () => {
  const line = { description: "Labour (hours from field note)", qty: 3, unitPriceCents: null, kind: "labor" as const };
  assert.equal(matchPriceBook(line, book)?.unitPriceCents, 7500);
});

test("material line never matches a labor entry", () => {
  const line = { description: "Handyman labor", qty: 1, unitPriceCents: null, kind: "material" as const };
  assert.equal(matchPriceBook(line, book), null);
});

test("unknown item stays unmatched ($0 for office)", () => {
  const line = { description: "Custom cedar gate", qty: 1, unitPriceCents: null, kind: "other" as const };
  assert.equal(matchPriceBook(line, book), null);
});

test("ambiguous tie at different prices does not match", () => {
  const tied: PriceBookEntry[] = [
    { description: "Fan", unit: "each", unitPriceCents: 5000, kind: "material" },
    { description: "Fan", unit: "each", unitPriceCents: 9000, kind: "material" },
  ];
  const line = { description: "Fan", qty: 1, unitPriceCents: null, kind: "material" as const };
  assert.equal(matchPriceBook(line, tied), null);
});

test("specific labor entry beats generic hourly rate (Dec 26 Luna A/B)", () => {
  const withFaucet: PriceBookEntry[] = [
    { description: "Labor — general repair", unit: "hour", unitPriceCents: 7500, kind: "labor" },
    { description: "Faucet replacement (labor)", unit: "each", unitPriceCents: 15000, kind: "labor" },
  ];
  const faucet = { description: "Standard faucet labor", qty: 1, unitPriceCents: null, kind: "labor" as const };
  assert.equal(matchPriceBook(faucet, withFaucet)?.unitPriceCents, 15000);
  // Generic labor still gets the hourly rate, never the faucet price.
  const generic = { description: "Labor", qty: 2, unitPriceCents: null, kind: "labor" as const };
  assert.equal(matchPriceBook(generic, withFaucet)?.unitPriceCents, 7500);
});

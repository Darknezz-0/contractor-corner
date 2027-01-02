// Draft-and-approve outgoing work (MyCo verdict, Jan 2, 2027):
// voice-invoice parsing never guesses a customer, materials split is
// labeled, sanity flags warn, follow-up wording is honest about
// manual deposit payment.

import assert from "node:assert/strict";
import test from "node:test";
import {
  amountSanityFlag,
  followupWording,
  isStale,
  parseVoiceInvoice,
} from "../lib/outgoing-core";

const CUSTOMERS = [
  { id: 1, name: "Cheryl Twillegar", email: "cheryl@example.com", phone: "" },
  { id: 2, name: "Cheryl Smith", email: "", phone: "555" },
  { id: 3, name: "Bill Koester", email: "bill@example.com", phone: "" },
];

test("voice invoice: amount, materials, description, one match", () => {
  const p = parseVoiceInvoice(
    "Send Bill an invoice for $400 for deck repair, materials $120 lumber",
    CUSTOMERS,
  );
  assert.equal(p.totalCents, 40000);
  assert.equal(p.materialsCents, 12000);
  assert.match(p.description, /deck repair/i);
  assert.deepEqual(p.matches.map((m) => m.id), [3]);
});

test("voice invoice: ambiguous first name returns both, never guesses", () => {
  const p = parseVoiceInvoice("Send Cheryl an invoice for $400", CUSTOMERS);
  assert.equal(p.matches.length, 2);
  assert.equal(p.totalCents, 40000);
});

test("voice invoice: full name disambiguates", () => {
  const p = parseVoiceInvoice("Invoice Cheryl Smith 250 dollars for gutter cleaning", CUSTOMERS);
  assert.deepEqual(p.matches.map((m) => m.id), [2]);
  assert.equal(p.totalCents, 25000);
});

test("voice invoice: no amount is null, materials alone is not a total split", () => {
  const p = parseVoiceInvoice("Send Bill an invoice for the deck", CUSTOMERS);
  assert.equal(p.totalCents, null);
  const q = parseVoiceInvoice("Bill, invoice materials $120", CUSTOMERS);
  assert.equal(q.materialsCents, null);
});

test("sanity flag: big amount and 3x average warn, normal passes", () => {
  assert.ok(amountSanityFlag(500000, null));
  assert.ok(amountSanityFlag(40000, 10000));
  assert.equal(amountSanityFlag(40000, 30000), null);
  assert.equal(amountSanityFlag(40000, null), null);
});

test("follow-up wording: quote and invoice, no fake payment claim", () => {
  const q = followupWording({
    kind: "quote",
    firstName: "Cheryl",
    businessName: "Precision",
    jobTitle: "Deck",
    amountText: "$400.00",
    docNumber: "EST-1001",
  });
  assert.match(q.body, /EST-1001/);
  const inv = followupWording({
    kind: "invoice",
    firstName: "Bill",
    businessName: "Precision",
    jobTitle: "Deck",
    amountText: "$400.00",
    docNumber: "INV-1001",
  });
  assert.match(inv.body, /pay us directly/);
  assert.doesNotMatch(inv.body, /pay online|click to pay/i);
});

test("staleness: 3-day threshold", () => {
  const now = Date.parse("2027-01-10T12:00:00Z");
  assert.equal(isStale("2027-01-06T12:00:00Z", now), true);
  assert.equal(isStale("2027-01-09T12:00:00Z", now), false);
});

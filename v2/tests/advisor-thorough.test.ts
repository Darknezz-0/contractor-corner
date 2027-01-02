import { test } from "node:test";
import assert from "node:assert/strict";
import { completenessQuestions, selfCheckDrafts, advisorCheckedSummary } from "../lib/advisor/thorough";

test("no-guess gate: build work without size or materials asks first", () => {
  const qs = completenessQuestions("Build a deck out back", false);
  assert.ok(qs.some((q) => /size or quantity/i.test(q)));
  assert.ok(qs.some((q) => /materials/i.test(q)));
});

test("complete note passes the gate", () => {
  const qs = completenessQuestions(
    "Build a 10x15 ft deck, materials included, lumber from Home Depot, easy gate access, haul away old deck debris, disposal included",
    false,
  );
  assert.equal(qs.length, 0);
});

test("removal without disposal asks", () => {
  const qs = completenessQuestions("Tear out the old fence, 60 ft, materials included", false);
  assert.ok(qs.some((q) => /disposal/i.test(q)));
});

test("self-check flags unpriced, duplicates, labor without materials, photo lines", () => {
  const w = selfCheckDrafts(
    [
      { description: "Deck labor", qty: 1, unitPriceCents: 0, kind: "labor" },
      { description: "Deck labor", qty: 1, unitPriceCents: 50000, kind: "labor" },
      { description: "Railing (from photo — unverified)", qty: 1, unitPriceCents: 20000, kind: "other" },
    ],
    [],
  );
  assert.ok(w.some((x) => /no price/i.test(x)));
  assert.ok(w.some((x) => /duplicate/i.test(x)));
  assert.ok(w.some((x) => /no materials/i.test(x)));
  assert.ok(w.some((x) => /unverified/i.test(x)));
});

test("self-check flags price-book outliers", () => {
  const w = selfCheckDrafts(
    [{ description: "Fan install", qty: 1, unitPriceCents: 90000, kind: "labor" },
     { description: "Fan", qty: 1, unitPriceCents: 10000, kind: "material" }],
    [{ description: "Fan install", unitPriceCents: 15000 }],
  );
  assert.ok(w.some((x) => /price book/i.test(x)));
});

test("checked summary names tools and counts", () => {
  const s = advisorCheckedSummary({ priceBookCount: 12, historyCount: 3, photosUsed: 2, questionCount: 1, warningCount: 2 });
  assert.match(s, /price book \(12 prices\)/);
  assert.match(s, /past approved jobs \(3\)/);
  assert.match(s, /1 question, 2 warnings/);
  assert.match(s, /Office approves every line/);
});

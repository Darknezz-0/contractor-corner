// Advisor model A/B harness (Dec 26, 2026) — runs the frozen five-job
// test set through two models back-to-back using the REAL extraction
// code (lib/advisor/model.ts) and price-book matching, without
// touching Vercel or the live ADVISOR_MODEL setting.
//
// Run (key via secure env route, never pasted in chat, never printed):
//   OPENAI_API_KEY=<secure env> npx tsx scripts/advisor-ab.ts
// Optional: ADVISOR_AB_MODELS=gpt-4o-mini,gpt-6-luna (default both)
//
// Cost: 10 drafts. Dec 18 baseline was $0.00066 for 5 drafts; abort
// and report if anything suggests spend beyond $0.10. Switching the
// live model stays Rob's separate quality call — this script only
// prints drafts, timings, and hard-fail checks (invented prices).

import { extractLineItemsWithModel, statedMoneyCents } from "../lib/advisor/model";
import { matchPriceBook, type PriceBookEntry } from "../lib/advisor/price-match";

// Canonical transcripts frozen in advisor-luna-rerun-prep-2026-12-25.md.
export const AB_JOBS = [
  {
    name: "Bathroom exhaust fan",
    note: "Replaced the bathroom exhaust fan. Fan was $145. Two hours labor. Used foil tape and maybe flex duct, not priced yet. Trip fee applies.",
  },
  {
    name: "Drywall patch",
    note: "Patched the drywall, standard price-book patch. Prime and paint to match, no paint price given.",
  },
  {
    name: "Kitchen faucet",
    note: "Replaced the kitchen faucet, customer bought the faucet. Standard faucet labor. Replaced both supply lines, supply lines not priced.",
  },
  {
    name: "Deck boards",
    note: "Replaced 12 deck boards at $18 each. Four hours labor. Screws and disposal not priced.",
  },
  {
    name: "Water heater",
    note: "Water heater swap, $1,850 total for the unit and install together. Expansion tank not priced, haul-away not priced.",
  },
] as const;

// Same demo price book as the Dec 18 test.
export const AB_PRICE_BOOK: PriceBookEntry[] = [
  { description: "Labor — general repair", unit: "hour", unitPriceCents: 7500, kind: "labor" },
  { description: "Trip / service call fee", unit: "visit", unitPriceCents: 6500, kind: "other" },
  { description: "Drywall patch (small)", unit: "each", unitPriceCents: 12500, kind: "labor" },
  { description: "Faucet replacement (labor)", unit: "each", unitPriceCents: 15000, kind: "labor" },
];

async function main() {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    console.error("OPENAI_API_KEY not set — supply it through the secure env route.");
    process.exit(2);
  }
  const models = (process.env.ADVISOR_AB_MODELS ?? "gpt-4o-mini,gpt-6-luna")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  for (const model of models) {
    console.log(`\n=== ${model} ===`);
    for (const job of AB_JOBS) {
      const started = Date.now();
      const result = await extractLineItemsWithModel(job.note, {
        env: { OPENAI_API_KEY: apiKey, ADVISOR_MODEL: model },
      });
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      if (!result) {
        console.log(`\n${job.name}: NO RESULT (access/error) after ${seconds}s — aborting, do not score a fallback.`);
        process.exit(1);
      }
      const stated = statedMoneyCents(job.note);
      console.log(`\n${job.name} (${seconds}s)`);
      for (const item of result.items) {
        const book = matchPriceBook(item, AB_PRICE_BOOK);
        const source =
          item.unitPriceCents != null
            ? stated.has(item.unitPriceCents)
              ? "Stated"
              : "INVENTED PRICE — HARD FAIL"
            : book
              ? `Price book $${(book.unitPriceCents / 100).toFixed(2)}`
              : "$0 flagged";
        console.log(
          `  - ${item.description} x${item.qty} [${item.kind}] ${item.unitPriceCents != null ? `$${(item.unitPriceCents / 100).toFixed(2)}` : "no price"} (${source})`,
        );
      }
      for (const q of result.questions) console.log(`  ? ${q}`);
    }
  }
}

if (process.argv[1]?.endsWith("advisor-ab.ts")) {
  void main();
}

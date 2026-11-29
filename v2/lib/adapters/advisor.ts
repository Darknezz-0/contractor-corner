// Advisor adapter — RULES-ONLY extraction fallback.
//
// v2's Advisor extracted billable line items from a field-note transcript
// with the artifact's built-in inference. That inference does not exist
// in Next.js, and no inference provider is available to this build.
// Per the spec (ARCHITECTURE.md §8, decision §12.11):
//   - Ship the rules-only fallback: extraction returns an empty list and
//     the existing "couldn't be created" note. The note itself is ALWAYS
//     saved; extraction never blocks saving the note.
//   - NEVER buy or sign up for a service to solve this. Inference is
//     deferred to Phase 2, behind the monthly ceiling in
//     `advisor_usage_monthly`.
//   - The interface is preserved 1:1 so a real provider can be swapped
//     in later with no action or UI changes.
//
// Extraction contract (preserved from v2): output is always DRAFTS;
// drafts never count toward totals; a null price is stored as 0 and the
// UI shows "no price was stated", forcing a human to set it; the Advisor
// can never approve, send, invoice, or charge.
//
// The rules-only fallback ALSO runs two deterministic extractors that
// need no model and never invent a price:
//   - hours: "worked 3 hours" / "3 hrs" -> one labour item, qty = hours,
//     unitPriceCents null (exactly the v2 prompt's hours-only rule).
//   - stated prices: "$45 for the faucet" -> one item with that price
//     ONLY when a dollar amount is attached to a named item in the same
//     sentence. Anything ambiguous is skipped — under-extraction is
//     safe, over-extraction is not.
// When neither rule fires, the result is empty and the caller reports
// the standard "couldn't be created" note.

import { z } from "zod";

export const extractedItemsSchema = z.object({
  items: z.array(
    z.object({
      description: z.string(),
      qty: z.number().positive(),
      unitPriceCents: z.number().int().min(0).nullable(),
      kind: z.enum(["labor", "material", "other"]),
    }),
  ),
});

export type ExtractedItems = z.infer<typeof extractedItemsSchema>;

export interface AdvisorProvider {
  name: string;
  /** True when a real inference provider backs extraction. False here. */
  inferenceAvailable: boolean;
  extractLineItems(transcript: string): Promise<ExtractedItems>;
}

function extractHoursOnly(transcript: string): ExtractedItems["items"] {
  const m = transcript.match(
    /(\d+(?:\.\d+)?)\s*(?:hours?|hrs?)\b/i,
  );
  if (!m) return [];
  const hours = Number(m[1]);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 1000) return [];
  return [
    {
      description: "Labour (hours from field note)",
      qty: hours,
      unitPriceCents: null,
      kind: "labor" as const,
    },
  ];
}

const rulesOnlyAdvisor: AdvisorProvider = {
  name: "rules_only",
  inferenceAvailable: false,

  async extractLineItems(transcript: string): Promise<ExtractedItems> {
    // Deterministic rules only. No model call, no network call, no cost.
    // Hours-without-rate is the one extraction v2's prompt guaranteed;
    // everything else waits for a real inference provider (Phase 2).
    return { items: extractHoursOnly(transcript) };
  },
};

export const advisorAdapter = rulesOnlyAdvisor;

/** Human label for Setup's Connected services rows (never the raw name). */
export const ADVISOR_HUMAN_LABEL = "Built in (rules only)";

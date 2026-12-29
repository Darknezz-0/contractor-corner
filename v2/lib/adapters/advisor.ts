// Advisor adapter — configured model extraction with rules-only fallback.
//
// When `OPENAI_API_KEY` is configured on the server, field-note extraction
// uses the Advisor model (GPT-4o mini by default; ADVISOR_MODEL can switch it later). Without a key, at the
// monthly ceiling, or after any model failure, extraction falls back to
// deterministic rules and the note still saves.
//
// Extraction contract: output is always DRAFTS; drafts never count toward
// totals; a null price is stored as 0 and the UI shows "no price was
// stated", forcing a human to set it; the Advisor can never approve, send,
// invoice, or charge.

import {
  advisorHumanLabel,
  advisorModelConfigured,
  advisorProviderName,
  extractLineItemsWithModel,
  type ExtractedItems,
} from "@/lib/advisor/model";

export {
  advisorHumanLabel,
  advisorModelConfigured,
  advisorModelDisplayName,
  advisorModelId,
  advisorProviderName,
  extractedItemsSchema,
  type ExtractedItems,
} from "@/lib/advisor/model";

export interface AdvisorProvider {
  name: string;
  /** True only when a server model key is configured. */
  inferenceAvailable: boolean;
  extractLineItems(
    transcript: string,
    options?: {
      /** Signed photo URLs (max 4) sent as image inputs with the note. */
      photoUrls?: string[];
      /**
       * Reserves one monthly Advisor use immediately before a model call.
       * Return false (or throw) to skip the model and use rules only.
       */
      beforeModelCall?: () => Promise<boolean>;
      /** Guided-setup context for suggested ranges (area/trade). */
      businessContext?: {
        businessTypes?: string;
        serviceArea?: string;
        serviceZip?: string;
      };
    },
  ): Promise<AdvisorExtraction>;
}

function extractHoursOnly(transcript: string): ExtractedItems["items"] {
  const m = transcript.match(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?)\b/i);
  if (!m) return [];
  const hours = Number(m[1]);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 1000) return [];
  return [
    {
      description: "Labour (hours from field note)",
      qty: hours,
      unitPriceCents: null,
      kind: "labor" as const,
      origin: "note" as const,
      suggestedLowCents: null,
      suggestedHighCents: null,
      priceConfidence: null,
      priceBasis: null,
    },
  ];
}

export type AdvisorExtraction = ExtractedItems & { notice?: string | null };

function rulesOnlyExtraction(transcript: string): AdvisorExtraction {
  // Deterministic rules only. No model call, no network call, no cost.
  return { items: extractHoursOnly(transcript), visibleInPhoto: [], cannotVerify: [], questions: [] };
}

export const advisorAdapter: AdvisorProvider = {
  get name() {
    return advisorProviderName();
  },
  get inferenceAvailable() {
    return advisorModelConfigured();
  },

  async extractLineItems(transcript, options) {
    if (!transcript.trim() || !advisorModelConfigured()) {
      return rulesOnlyExtraction(transcript);
    }

    if (options?.beforeModelCall) {
      try {
        if (!(await options.beforeModelCall())) {
          return rulesOnlyExtraction(transcript);
        }
      } catch {
        // Ceiling reached or usage could not be recorded: do not spend on
        // a model call, but still create any rules-only draft.
        return rulesOnlyExtraction(transcript);
      }
    }

    const photoUrls = (options?.photoUrls ?? []).slice(0, 4);
    const extracted = await extractLineItemsWithModel(transcript, undefined, photoUrls, options?.businessContext);
    if (extracted) return extracted;
    if (photoUrls.length > 0) {
      // Photo input failed: fall back to a text-only draft, never crash.
      const textOnly = await extractLineItemsWithModel(transcript, undefined, [], options?.businessContext);
      if (textOnly) {
        return {
          ...textOnly,
          notice: "Advisor couldn't read the job photos this time, so this draft came from the note only.",
        };
      }
      return {
        ...rulesOnlyExtraction(transcript),
        notice: "Advisor couldn't read the job photos this time, so this draft came from the note only.",
      };
    }
    return rulesOnlyExtraction(transcript);
  },
};

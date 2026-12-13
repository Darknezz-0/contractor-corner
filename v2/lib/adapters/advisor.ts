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
      /**
       * Reserves one monthly Advisor use immediately before a model call.
       * Return false (or throw) to skip the model and use rules only.
       */
      beforeModelCall?: () => Promise<boolean>;
    },
  ): Promise<ExtractedItems>;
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
    },
  ];
}

function rulesOnlyExtraction(transcript: string): ExtractedItems {
  // Deterministic rules only. No model call, no network call, no cost.
  return { items: extractHoursOnly(transcript) };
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

    const extracted = await extractLineItemsWithModel(transcript);
    return extracted ?? rulesOnlyExtraction(transcript);
  },
};

// Guided Advisor setup (Rob, Dec 29, 2026) — business type/trades,
// service area, internal material markup, example estimate preview.
// Pure helpers only: no DB, no model. Rules from Zero review:
// - Markup is NOT margin, internal/office only, never client-visible.
// - Markup applies ONLY to Advisor-suggested material cost ranges and
//   the example preview. Stated, price-book and history prices are
//   already customer prices — marking them up again is double markup.
// - Suggested prices are estimates for the service area, never live
//   supplier prices. No supplier matching is claimed anywhere.
// - Seeding merges by description and never overwrites edited prices.

import {
  STARTER_PRICE_BOOKS,
  type StarterItem,
  type TradeTemplate,
} from "@/lib/features";

export interface BusinessTypeOption {
  id: string;
  label: string;
  template: TradeTemplate;
}

export const BUSINESS_TYPES: BusinessTypeOption[] = [
  { id: "handyman", label: "Handyman / home repair", template: "handyman" },
  { id: "general", label: "General contracting / remodeling", template: "general" },
  { id: "lawn", label: "Lawn care / landscaping", template: "lawn" },
  { id: "cleaning", label: "Cleaning", template: "cleaning" },
  { id: "junk", label: "Junk removal / hauling", template: "junk" },
  { id: "plumbing", label: "Plumbing", template: "handyman" },
  { id: "electrical", label: "Electrical", template: "handyman" },
  { id: "painting", label: "Painting", template: "handyman" },
  { id: "roofing", label: "Roofing", template: "general" },
  { id: "hvac", label: "HVAC", template: "handyman" },
  { id: "concrete", label: "Concrete", template: "general" },
  { id: "other", label: "Other", template: "general" },
];

export const DEFAULT_MARKUP_PERCENT = 20;
export const MAX_MARKUP_PERCENT = 200;

export function clampMarkupPercent(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return DEFAULT_MARKUP_PERCENT;
  return Math.max(0, Math.min(MAX_MARKUP_PERCENT, Math.round(n)));
}

/** US ZIP: 5 digits, optional +4. Empty is allowed (optional field). */
export function validServiceZip(zip: string): boolean {
  const z = zip.trim();
  return z === "" || /^\d{5}(-\d{4})?$/.test(z);
}

export function businessTypeLabels(ids: string[]): string[] {
  return BUSINESS_TYPES.filter((t) => ids.includes(t.id)).map((t) => t.label);
}

/** Starter items for the chosen types, deduped by description. */
export function starterItemsForTypes(ids: string[]): StarterItem[] {
  const seen = new Set<string>();
  const out: StarterItem[] = [];
  const templates = new Set<TradeTemplate>(
    BUSINESS_TYPES.filter((t) => ids.includes(t.id)).map((t) => t.template),
  );
  if (templates.size === 0) templates.add("general");
  for (const template of templates) {
    for (const item of STARTER_PRICE_BOOKS[template]) {
      const key = item.description.toLowerCase().trim();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

/**
 * Items to insert when merging seeds into an existing price book:
 * only descriptions not already present. Existing (possibly edited)
 * prices are never touched.
 */
export function missingStarterItems(
  ids: string[],
  existingDescriptions: string[],
): StarterItem[] {
  const existing = new Set(
    existingDescriptions.map((d) => d.toLowerCase().trim()),
  );
  return starterItemsForTypes(ids).filter(
    (item) => !existing.has(item.description.toLowerCase().trim()),
  );
}

/**
 * Apply internal markup to an Advisor-suggested MATERIAL cost range.
 * Labor/other suggested ranges are customer prices already and pass
 * through unchanged. Rounded to $5 to avoid false precision.
 */
export function applyMarkupToSuggestedRange(
  kind: "labor" | "material" | "other",
  lowCents: number,
  highCents: number,
  markupPercent: number,
): { lowCents: number; highCents: number } {
  if (kind !== "material") return { lowCents, highCents };
  const factor = 1 + clampMarkupPercent(markupPercent) / 100;
  const round5 = (c: number) => Math.max(500, Math.round((c * factor) / 500) * 500);
  return { lowCents: round5(lowCents), highCents: round5(highCents) };
}

export interface ExampleLine {
  description: string;
  qty: number;
  unit: string;
  kind: "labor" | "material" | "other";
  /** Customer-facing example price. Markup already inside material. */
  unitPriceCents: number;
  flagged: string;
}

/**
 * Example estimate preview for the guided setup. Built from starter
 * items so it matches what lands in the price book, plus one sample
 * materials line showing markup folded in (percent never shown to a
 * customer; this preview is office-only). Clearly an example.
 */
export function buildExampleEstimate(
  ids: string[],
  markupPercent: number,
): { lines: ExampleLine[]; totalCents: number } {
  const items = starterItemsForTypes(ids).filter((i) => i.unitPriceCents > 0);
  const lines: ExampleLine[] = items.slice(0, 3).map((item) => ({
    description: item.description,
    qty: 1,
    unit: item.unit,
    kind: item.kind,
    unitPriceCents: item.unitPriceCents,
    flagged: "Example price — edit in Prices",
  }));
  const sampleMaterialCostCents = 10000; // $100 sample materials
  const marked = applyMarkupToSuggestedRange(
    "material",
    sampleMaterialCostCents,
    sampleMaterialCostCents,
    markupPercent,
  );
  lines.push({
    description: "Sample materials ($100 cost, your markup folded in)",
    qty: 1,
    unit: "lot",
    kind: "material",
    unitPriceCents: marked.lowCents,
    flagged: "Example only — markup stays internal, never on the estimate",
  });
  return {
    lines,
    totalCents: lines.reduce((sum, l) => sum + l.qty * l.unitPriceCents, 0),
  };
}

export const LOCATION_CAVEAT =
  "Suggested prices are estimates for your service area — not live supplier prices. Office checks every price before a customer sees it.";

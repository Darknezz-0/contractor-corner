// Price-book matching for Advisor-drafted lines (Rob, Dec 16, 2026).
//
// Order of pricing truth for a drafted line:
//   1. A price stated in the field note always wins (handled upstream —
//      matching only runs on lines with no stated price).
//   2. The company's own active price book: a confident match fills the
//      unit price and the line is marked price-book-sourced.
//   3. No confident match: the line stays $0, flagged for the office to
//      price. The Advisor never invents a market price in this pass;
//      live store pricing is a parked future toggle.
//
// Matching is deterministic and conservative: a wrong price is worse
// than a $0 the office has to fill in.

export interface PriceBookEntry {
  description: string;
  unit: string;
  unitPriceCents: number;
  kind: "labor" | "material" | "other";
}

export interface DraftLine {
  description: string;
  qty: number;
  unitPriceCents: number | null;
  kind: "labor" | "material" | "other";
}

const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "of", "for", "to", "with", "per",
  "each", "ea", "install", "installed", "installation", "replace",
  "replacement", "repair", "new", "job", "work", "service",
]);

const SYNONYMS: Record<string, string> = {
  labour: "labor",
  hrs: "hour",
  hr: "hour",
  hours: "hour",
  sqft: "sq",
  "sq-ft": "sq",
  feet: "ft",
  foot: "ft",
};

export function priceTokens(text: string): Set<string> {
  const tokens = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (!raw) continue;
    const token = SYNONYMS[raw] ?? raw;
    if (STOPWORDS.has(token)) continue;
    // Light plural folding so "fans" matches "fan".
    tokens.add(token.length > 3 && token.endsWith("s") ? token.slice(0, -1) : token);
  }
  return tokens;
}

function isHourly(entry: PriceBookEntry): boolean {
  const unit = entry.unit.toLowerCase();
  return entry.kind === "labor" && /\b(hour|hr)\b/.test(unit);
}

/**
 * Score a draft line against one price-book entry. Returns 0 for no
 * match. A match needs every significant token of the shorter side to
 * appear on the other side (so "bathroom fan" matches "Bathroom exhaust
 * fan" only via the shared tokens bathroom+fan being all of the draft),
 * with at least one shared token — plus a kind check: labor lines only
 * match labor entries, materials never match labor.
 */
export function priceMatchScore(line: DraftLine, entry: PriceBookEntry): number {
  if (entry.unitPriceCents <= 0) return 0;
  if (line.kind === "labor" && entry.kind !== "labor") return 0;
  if (line.kind === "material" && entry.kind === "labor") return 0;

  const lineTokens = priceTokens(line.description);
  const entryTokens = priceTokens(entry.description);

  // Hours from a field note ("Labour (hours from field note)") match an
  // hourly labor rate in the book. Scored below a specific containment
  // match so "Standard faucet labor" prices from the faucet-labor entry
  // ($150), not the generic hourly rate ($75) — found in the Dec 26
  // Luna A/B, where the old score of 2 always beat specific entries.
  if (
    line.kind === "labor" &&
    isHourly(entry) &&
    (lineTokens.has("labor") || lineTokens.has("hour"))
  ) {
    return 0.5;
  }

  if (lineTokens.size === 0 || entryTokens.size === 0) return 0;
  let shared = 0;
  let sharedSpecific = 0;
  for (const token of lineTokens) {
    if (entryTokens.has(token)) {
      shared++;
      if (token !== "labor" && token !== "hour") sharedSpecific++;
    }
  }
  // Sharing only the word "labor"/"hour" with a specific entry is not
  // a match ("Labor" must not price as faucet labor).
  if (shared > 0 && sharedSpecific === 0) return 0;
  if (shared === 0) return 0;
  const shorter = Math.min(lineTokens.size, entryTokens.size);
  if (shared < shorter) return 0; // every token of the shorter side must match
  // Prefer tighter matches: full containment both ways scores highest.
  return shared / Math.max(lineTokens.size, entryTokens.size);
}

/** Best confident price-book match for a line, or null. Ties: no match. */
export function matchPriceBook(
  line: DraftLine,
  entries: PriceBookEntry[],
): PriceBookEntry | null {
  if (line.unitPriceCents != null) return null; // stated price always wins
  let best: PriceBookEntry | null = null;
  let bestScore = 0;
  let tied = false;
  for (const entry of entries) {
    const score = priceMatchScore(line, entry);
    if (score > bestScore) {
      best = entry;
      bestScore = score;
      tied = false;
    } else if (score > 0 && score === bestScore && best && entry.unitPriceCents !== best.unitPriceCents) {
      tied = true;
    }
  }
  return tied ? null : best;
}

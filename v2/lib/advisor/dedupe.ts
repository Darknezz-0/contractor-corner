// Advisor line dedupe (Rob, Dec 29, 2026) — competitor estimate had
// duplicate dielectric/ball valve/angle stop lines repeated. Same
// normalized item + unit merges quantities (matching price) or flags
// for office check (conflicting price). Sizes stay in the key:
// 1/2" and 3/4" ball valves are NOT duplicates.

export interface DedupeItem {
  description: string;
  qty: number;
  unitPriceCents: number | null;
  kind: "labor" | "material" | "other";
  origin?: "note" | "photo" | "both";
  suggestedLowCents?: number | null;
  suggestedHighCents?: number | null;
  priceConfidence?: "high" | "medium" | "low" | null;
  priceBasis?: string | null;
}

const SYNONYMS: [RegExp, string][] = [
  [/\bdielectric unions?\b/g, "dielectric union"],
  [/\bangle stop valves?\b/g, "angle stop"],
  [/\bangle stops?\b/g, "angle stop"],
  [/\bball valves?\b/g, "ball valve"],
  [/\bshut[-\s]?off valves?\b/g, "shutoff valve"],
  [/\bsquare feet\b/g, "sq ft"],
  [/\bsq\.?\s*ft\.?\b/g, "sq ft"],
  [/\blinear feet\b/g, "linear ft"],
  [/\bhours?\b/g, "hour"],
  [/\bhrs?\b/g, "hour"],
];

const FILLER = new Set([
  "replace", "replacement", "install", "installation", "remove",
  "removal", "supply", "provide", "furnish", "new", "the", "a", "an",
  "for", "of", "with", "and", "labor", "labour", "material",
  "materials", "each", "ea",
]);

function singular(word: string): string {
  if (word.endsWith("valves")) return "valve";
  if (word.endsWith("ies") && word.length > 4) return `${word.slice(0, -3)}y`;
  if (word.endsWith("ses")) return word.slice(0, -2);
  if (word.endsWith("s") && !word.endsWith("ss") && word.length > 3) {
    return word.slice(0, -1);
  }
  return word;
}

/** Unit implied by the description; default each. */
export function unitFromDescription(description: string): string {
  const d = description.toLowerCase();
  if (/\bsq\.?\s*ft|square feet/.test(d)) return "sq ft";
  if (/\blinear (ft|feet)|\bper (ft|foot)|\/\s*ft\b/.test(d)) return "linear ft";
  if (/\b(hour|hr)\b/.test(d)) return "hour";
  if (/\bvisit\b/.test(d)) return "visit";
  if (/\bload\b/.test(d)) return "load";
  if (/\blot\b/.test(d)) return "lot";
  if (/\bgallon/.test(d)) return "gallon";
  if (/\byard\b/.test(d)) return "yard";
  return "each";
}

/** Normalized item key: synonyms, filler verbs, plurals removed; sizes kept. */
export function normalizedItemKey(description: string): string {
  let d = description
    .toLowerCase()
    .replace(/\(from photo[^)]*\)/g, " ")
    .replace(/[“”"]/g, " in ")
    .replace(/[^a-z0-9/.-]+/g, " ");
  for (const [pattern, replacement] of SYNONYMS) d = d.replace(pattern, replacement);
  const words = d
    .split(/\s+/)
    .filter(Boolean)
    .filter((w) => !FILLER.has(w))
    .map(singular)
    .sort();
  return `${words.join(" ")}|${unitFromDescription(description)}`;
}

const CONFIDENCE_RANK = { low: 0, medium: 1, high: 2 } as const;

function samePrice(a: DedupeItem, b: DedupeItem): boolean {
  if (a.unitPriceCents != null || b.unitPriceCents != null) {
    return a.unitPriceCents === b.unitPriceCents;
  }
  return (
    (a.suggestedLowCents ?? null) === (b.suggestedLowCents ?? null) &&
    (a.suggestedHighCents ?? null) === (b.suggestedHighCents ?? null)
  );
}

export interface DedupeResult<T extends DedupeItem> {
  items: T[];
  merged: number;
  flagged: string[];
}

/**
 * Merge duplicate Advisor lines. Same normalized item+unit+kind and
 * same price: quantities add, confidence drops to the lower one,
 * basis notes the merge. Conflicting price: both kept, both flagged
 * possible-duplicate for office check — never silently dropped.
 */
export function dedupeAdvisorItems<T extends DedupeItem>(items: T[]): DedupeResult<T> {
  const out: T[] = [];
  const byKey = new Map<string, T>();
  let merged = 0;
  const flagged: string[] = [];

  for (const item of items) {
    const key = `${normalizedItemKey(item.description)}|${item.kind}`;
    const existing = byKey.get(key);
    if (!existing) {
      const copy = { ...item };
      byKey.set(key, copy);
      out.push(copy);
      continue;
    }
    if (samePrice(existing, item)) {
      existing.qty = Math.round((existing.qty + item.qty) * 100) / 100;
      if (
        existing.priceConfidence &&
        item.priceConfidence &&
        CONFIDENCE_RANK[item.priceConfidence] <
          CONFIDENCE_RANK[existing.priceConfidence]
      ) {
        existing.priceConfidence = item.priceConfidence;
      }
      const note = "Merged duplicate lines — office check quantities.";
      existing.priceBasis = existing.priceBasis
        ? `${existing.priceBasis} ${note}`.slice(0, 240)
        : note;
      merged++;
    } else {
      const note = "Possible duplicate line — office check before approving.";
      for (const line of [existing, item]) {
        line.priceBasis = line.priceBasis?.includes("Possible duplicate")
          ? line.priceBasis
          : `${line.priceBasis ? `${line.priceBasis} ` : ""}${note}`.slice(0, 240);
      }
      flagged.push(item.description);
      out.push({ ...item });
    }
  }
  return { items: out, merged, flagged };
}

/**
 * Deterministic scope-confirmation warnings where duplicates and
 * misses usually hide: footage, shutoffs, wall access, measurements.
 */
export function scopeWarnings(
  items: Pick<DedupeItem, "description">[],
  transcript = "",
): string[] {
  const text = `${transcript} ${items.map((i) => i.description).join(" ")}`.toLowerCase();
  const warnings: string[] = [];
  if (/\b(valve|pipe|plumb|faucet|water heater|drain|sewer|pex|copper)\b/.test(text)) {
    warnings.push("Confirm shutoff locations and that they hold before pricing valves/pipe work?");
    warnings.push("Confirm wall/floor access — is opening and patching included or excluded?");
  }
  if (/\b(pipe|pex|copper|wire|conduit|duct|fence|trim|baseboard)\b/.test(text)) {
    warnings.push("Confirm footage/lengths measured on site, not estimated from photos?");
  }
  if (/\b(floor|tile|paint|drywall|roof|siding|deck|concrete|mulch)\b/.test(text)) {
    warnings.push("Confirm measurements/footage and waste allowance before approving?");
  }
  if (/\b(electric|panel|breaker|outlet|circuit)\b/.test(text)) {
    warnings.push("Confirm panel capacity and access before approving electrical lines?");
  }
  return [...new Set(warnings)].slice(0, 4);
}

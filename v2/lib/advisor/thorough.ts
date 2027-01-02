// Advisor Phase 1 (Rob, Jan 2, 2027): thorough like Muse works —
// check before drafting, ask instead of guessing, re-read the draft.
// Deterministic code only: no extra model calls, no new vendors.

export interface DraftLineLike {
  description: string;
  qty: number;
  unitPriceCents: number;
  kind: "labor" | "material" | "other";
  origin?: string;
  source?: string;
}

const has = (t: string, re: RegExp) => re.test(t);

/** Missing-detail gate. Critical gaps become questions BEFORE priced
 *  lines are trusted; Advisor never invents the missing fact. */
export function completenessQuestions(transcript: string, hasPhotos: boolean): string[] {
  const t = transcript.toLowerCase();
  const qs: string[] = [];
  const hasQty = has(t, /\b\d+(\.\d+)?\s*(x|by)\s*\d+/) || has(t, /\b\d+(\.\d+)?\s*(x|by|ft|feet|foot|in|inch|inches|sq|square|yd|yard|each|ea|hours?|hrs?)\b/) || has(t, /\b\d+\s*(of|doors?|windows?|rooms?|fixtures?|units?)\b/);
  const hasPrice = has(t, /\$\s?\d/) || has(t, /\b\d+\s*dollars?\b/);
  const buildWork = has(t, /\b(build|install|replace|add|construct|remodel|deck|fence|roof|floor|tile|drywall|concrete|pour|frame)\b/);
  const hasMaterials = has(t, /\b(material|lumber|wood|board|shingle|tile|drywall|concrete|pipe|wire|fixture|paint|supply|supplies|home depot|lowes|menards|included|customer (provides|supplies|has))\b/);
  const removal = has(t, /\b(tear ?(out|off|down)|demolish|demo|remove|removal|haul|disposal|dumpster|debris|old (deck|roof|fence|floor))\b/);
  const hasDisposal = has(t, /\b(disposal|dumpster|haul|dump|debris included|remove (the )?(debris|trash|old))\b/);
  const accessRisk = has(t, /\b(roof|second stor|2nd stor|ladder|steep|attic|crawl ?space|basement stairs|tight|gate|fence line)\b/);
  const hasAccess = has(t, /\b(access|ladder|scaffold|lift|stairs|gate|easy|clear|open)\b/);
  const permitWork = has(t, /\b(structural|load[- ]bearing|electrical panel|rewire|gas line|sewer|addition|permit|inspection|code)\b/);
  const hasPermit = has(t, /\b(permit|inspection|code|city|county)\b/);

  if (buildWork && !hasQty && !hasPrice && !hasPhotos) {
    qs.push("What size or quantity is this — dimensions, count, or hours? Advisor won't guess the size.");
  }
  if (buildWork && !hasMaterials) {
    qs.push("Are materials included in your price, or does the customer supply them? Which materials?");
  }
  if (removal && !hasDisposal) {
    qs.push("Is tear-out and disposal/haul-away included, or is that separate?");
  }
  if (accessRisk && !hasAccess) {
    qs.push("How is access — ladder, roof pitch, stairs, gate, or tight space that changes labor time?");
  }
  if (permitWork && !hasPermit) {
    qs.push("Does this need a permit or inspection, and who handles it?");
  }
  return qs.slice(0, 4);
}

/** Post-draft self-check: Advisor re-reads its own lines. Warnings are
 *  plain language for the office; nothing is auto-changed or priced. */
export function selfCheckDrafts(
  lines: DraftLineLike[],
  book: { description: string; unitPriceCents: number }[],
): string[] {
  const warnings: string[] = [];
  const seen = new Map<string, number>();
  for (const l of lines) {
    const key = `${l.kind}|${l.description.toLowerCase().replace(/\s*\(from photo[^)]*\)/i, "").trim()}`;
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  for (const [key, n] of seen) {
    if (n > 1) warnings.push(`Possible duplicate: "${key.split("|")[1]}" appears ${n} times — check quantities.`);
  }
  const unpriced = lines.filter((l) => l.unitPriceCents <= 0);
  if (unpriced.length > 0) {
    warnings.push(`${unpriced.length} line${unpriced.length === 1 ? " has" : "s have"} no price yet — office must price before sending.`);
  }
  for (const l of lines) {
    if (l.unitPriceCents <= 0) continue;
    const match = book.find(
      (b) => b.unitPriceCents > 0 && b.description.toLowerCase() === l.description.toLowerCase().replace(/\s*\(from photo[^)]*\)/i, "").trim(),
    );
    if (match && (l.unitPriceCents > match.unitPriceCents * 3 || l.unitPriceCents < match.unitPriceCents / 3)) {
      warnings.push(`"${l.description}" is far from your price book — check the amount and quantity.`);
    }
    if (l.qty > 1000) warnings.push(`"${l.description}" quantity looks very large (${l.qty}) — check it.`);
  }
  const hasLabor = lines.some((l) => l.kind === "labor");
  const hasMaterial = lines.some((l) => l.kind === "material");
  if (hasLabor && !hasMaterial && lines.length > 0) {
    warnings.push("Labor is drafted but no materials line — are materials included, customer-supplied, or missing?");
  }
  const photoLines = lines.filter((l) => /from photo/i.test(l.description) || l.origin === "photo" || l.origin === "both");
  if (photoLines.length > 0) {
    warnings.push(`${photoLines.length} photo line${photoLines.length === 1 ? " is" : "s are"} unverified — confirm on site before sending.`);
  }
  const total = lines.reduce((s, l) => s + l.qty * l.unitPriceCents, 0);
  if (lines.length > 0 && total <= 0) warnings.push("Draft total is $0 — nothing is priced yet.");
  if (total > 100_000_00) warnings.push("Draft total is over $100,000 — double-check quantities and prices.");
  return warnings.slice(0, 6);
}

export function advisorCheckedSummary(input: {
  priceBookCount: number;
  historyCount: number;
  photosUsed: number;
  questionCount: number;
  warningCount: number;
}): string {
  const checked: string[] = [];
  checked.push(input.priceBookCount > 0 ? `price book (${input.priceBookCount} prices)` : "price book (empty)");
  checked.push(input.historyCount > 0 ? `past approved jobs (${input.historyCount})` : "past approved jobs (none yet)");
  checked.push(input.photosUsed > 0 ? `${input.photosUsed} job photo${input.photosUsed === 1 ? "" : "s"}` : "photos (none)");
  return `Advisor checked: ${checked.join(" · ")}. ${input.questionCount} question${input.questionCount === 1 ? "" : "s"}, ${input.warningCount} warning${input.warningCount === 1 ? "" : "s"}. Office approves every line.`;
}

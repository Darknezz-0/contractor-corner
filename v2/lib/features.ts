// Workspace feature toggles + business-size presets (Rob, Dec 15 2026).
//
// One platform, shaped to the business: at creation the owner picks a
// size (Solo / Small team / Company) and the app opens with the right
// features showing. Anything the default missed can be flipped in
// Setup → Features. Disabled means HIDDEN, never deleted — turning a
// feature back on brings its data and screens back untouched.
//
// Storage: workspaces.features (jsonb, migration 0007) +
// workspaces.business_size (text). Both optional: when the columns are
// absent or null (pre-migration, legacy workspaces), resolveFeatures
// falls back to a preset — solo when the business has one member,
// team otherwise — so nothing breaks and nobody loses a screen they
// were using with a crew.

export type BusinessSize = "solo" | "small_team" | "company";

/** Plain-English size choices shown on the picker (Rob, Dec 16, 2026). */
export const SIZE_OPTIONS: { value: BusinessSize; label: string; description: string }[] = [
  {
    value: "solo",
    label: "Solo — just me",
    description: "You are field and office. Full access, approve your own work, no invites or split screens.",
  },
  {
    value: "small_team",
    label: "Crew — small team",
    description:
      "You run the office, your crew works the field. They join with an invite code and see only their jobs, no money; you see everything.",
  },
  {
    value: "company",
    label: "Crew — company",
    description: "Bigger operation — same office and field setup, with approvals and scheduling turned on too.",
  },
];

export interface WorkspaceFeatures {
  /** Team list + invite code in Setup. */
  team: boolean;
  /** Field drafts wait for office approval. Off = owner auto-approves own adds. */
  approvals: boolean;
  /** Scheduled dates on jobs + Scheduled filter. */
  scheduling: boolean;
  /** Price book tab + picker on the estimate. */
  priceBook: boolean;
  /** Advisor alerts sections + alert feed. */
  advisorAlerts: boolean;
  /** Customer text drafts section on a job. */
  customerTexts: boolean;
  /** Money tab (office only regardless — field never sees money). */
  moneyView: boolean;
  /** "N to sync" badge in the header. Capture itself always works. */
  offlineIndicator: boolean;
}

export type FeatureKey = keyof WorkspaceFeatures;

export const FEATURE_DEFS: {
  key: FeatureKey;
  label: string;
  description: string;
}[] = [
  {
    key: "team",
    label: "Team & invites",
    description: "Invite code and team list in Setup, so helpers can join as Field.",
  },
  {
    key: "approvals",
    label: "Office approvals",
    description:
      "Estimate items added in the field wait for office approval. Off: your own adds are approved right away (field helpers still send drafts).",
  },
  {
    key: "scheduling",
    label: "Scheduling",
    description: "Scheduled dates on jobs and the Scheduled filter on the Jobs tab.",
  },
  {
    key: "priceBook",
    label: "Price book",
    description: "Saved prices you can drop onto an estimate, plus the Prices tab.",
  },
  {
    key: "advisorAlerts",
    label: "Advisor alerts",
    description: "Heads-ups about missing materials, low margins, unpaid invoices and the like.",
  },
  {
    key: "customerTexts",
    label: "Customer texts",
    description: "Ready-to-send text drafts on each job — estimate, on-my-way, payment reminder.",
  },
  {
    key: "moneyView",
    label: "Money view",
    description: "The Money tab: collected, still owed, profit and the ledger. Office only either way.",
  },
  {
    key: "offlineIndicator",
    label: "Offline sync badge",
    description: "The “N to sync” badge in the header. Offline capture itself always stays on.",
  },
];

const ALL_ON: WorkspaceFeatures = {
  team: true,
  approvals: true,
  scheduling: true,
  priceBook: true,
  advisorAlerts: true,
  customerTexts: true,
  moneyView: true,
  offlineIndicator: true,
};

/** Preset per business size. Solo hides team + approvals; the rest stays. */
export function presetForSize(size: BusinessSize): WorkspaceFeatures {
  if (size === "solo") return { ...ALL_ON, team: false, approvals: false };
  return { ...ALL_ON };
}

/**
 * One-tap Solo → team switch (Chris/Rob, Dec 26, 2026): a solo owner
 * who hires help turns team invites on without hunting through
 * Setup → Features. Team + approvals come on (the small-team preset's
 * two solo-off switches); every other toggle the owner picked stays
 * exactly as it was. Pair with businessSize "small_team" when saving
 * so the size label matches the screens again.
 */
export function withTeamEnabled(features: WorkspaceFeatures): WorkspaceFeatures {
  return { ...features, team: true, approvals: true };
}

// --- Getting Started checklist -------------------------------------------
// The checklist must match the preset the owner actually picked
// (Chris/Rob, Dec 26, 2026): Solo hides team invites, so telling a
// solo owner to "Add a teammate" is a dead end — the invite code
// isn't even on screen. Keyed off the team FEATURE (the real gate),
// not the size label, so a solo owner who turned team on by hand
// gets the teammate step back.

export type ChecklistStepKey = "name" | "teammate" | "customer" | "job";

export function gettingStartedStepKeys(teamEnabled: boolean): ChecklistStepKey[] {
  return teamEnabled
    ? ["name", "teammate", "customer"]
    : ["name", "customer", "job"];
}

export function isBusinessSize(v: unknown): v is BusinessSize {
  return v === "solo" || v === "small_team" || v === "company";
}

/**
 * Resolve stored features (jsonb, may be null/partial/garbage) into a
 * complete set. Explicit booleans win; missing keys fall back to the
 * size preset, or — with no size recorded — solo for a one-member
 * business, team otherwise.
 */
export function resolveFeatures(
  raw: unknown,
  opts?: { businessSize?: unknown; memberCount?: number },
): WorkspaceFeatures {
  const size = isBusinessSize(opts?.businessSize)
    ? opts.businessSize
    : opts?.memberCount != null && opts.memberCount <= 1
      ? "solo"
      : "small_team";
  const base = presetForSize(size);
  if (!raw || typeof raw !== "object") return base;
  const stored = raw as Record<string, unknown>;
  const out = { ...base };
  for (const def of FEATURE_DEFS) {
    if (typeof stored[def.key] === "boolean") out[def.key] = stored[def.key] as boolean;
  }
  return out;
}

/** Keep only known boolean keys, for storage. */
export function sanitizeFeatures(input: Partial<WorkspaceFeatures>): WorkspaceFeatures {
  return resolveFeatures(input, { businessSize: "small_team" });
}

// --- Starter price books -------------------------------------------------
// Example items seeded at business creation so the first estimate
// isn't starting from zero. Prices are EXAMPLES in the book name and
// fully editable in Prices; nothing here is presented as the
// business's real pricing until they save their own version.

export interface StarterItem {
  description: string;
  unit: string;
  unitPriceCents: number;
  kind: "labor" | "material" | "other";
}

export type TradeTemplate = "handyman" | "lawn" | "cleaning" | "junk" | "general";

export function tradeTemplateFor(trade: string): TradeTemplate {
  const t = trade.toLowerCase();
  if (/lawn|landscape|mow|yard|garden/.test(t)) return "lawn";
  if (/clean|maid|janitor/.test(t)) return "cleaning";
  if (/junk|haul|removal|demo|debris/.test(t)) return "junk";
  if (/handyman|repair|remodel|carpent|plumb|electric|paint|home/.test(t)) return "handyman";
  return "general";
}

export const STARTER_PRICE_BOOKS: Record<TradeTemplate, StarterItem[]> = {
  handyman: [
    { description: "Labor — general repair", unit: "hour", unitPriceCents: 7500, kind: "labor" },
    { description: "Trip / service call fee", unit: "visit", unitPriceCents: 6500, kind: "other" },
    { description: "Drywall patch (small)", unit: "each", unitPriceCents: 12500, kind: "labor" },
    { description: "Faucet replacement (labor)", unit: "each", unitPriceCents: 15000, kind: "labor" },
    { description: "Materials (at cost + markup — edit me)", unit: "lot", unitPriceCents: 0, kind: "material" },
  ],
  lawn: [
    { description: "Mow, trim & blow (standard yard)", unit: "visit", unitPriceCents: 5500, kind: "labor" },
    { description: "Spring / fall cleanup", unit: "visit", unitPriceCents: 20000, kind: "labor" },
    { description: "Mulch installed", unit: "yard", unitPriceCents: 9500, kind: "material" },
    { description: "Hedge trimming", unit: "hour", unitPriceCents: 6000, kind: "labor" },
  ],
  cleaning: [
    { description: "Standard clean (2–3 bed)", unit: "visit", unitPriceCents: 15000, kind: "labor" },
    { description: "Deep clean", unit: "visit", unitPriceCents: 27500, kind: "labor" },
    { description: "Move-out clean", unit: "visit", unitPriceCents: 30000, kind: "labor" },
    { description: "Inside fridge / oven add-on", unit: "each", unitPriceCents: 3500, kind: "other" },
  ],
  junk: [
    { description: "Single item pickup", unit: "load", unitPriceCents: 9500, kind: "labor" },
    { description: "Half truck load", unit: "load", unitPriceCents: 27500, kind: "labor" },
    { description: "Full truck load", unit: "load", unitPriceCents: 45000, kind: "labor" },
    { description: "Dump fees (pass-through — edit me)", unit: "load", unitPriceCents: 0, kind: "other" },
  ],
  general: [
    { description: "Labor", unit: "hour", unitPriceCents: 7500, kind: "labor" },
    { description: "Trip / service call fee", unit: "visit", unitPriceCents: 6500, kind: "other" },
    { description: "Materials (at cost + markup — edit me)", unit: "lot", unitPriceCents: 0, kind: "material" },
  ],
};

export const STARTER_BOOK_NAME = "Starter price book — example prices, edit me";

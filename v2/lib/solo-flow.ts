// Solo unified flow (Rob, Dec 31, 2026): "Just me" is its own
// layout and flow — not Office view + Field view with a toggle, and
// not two sets of Getting Started steps. One core job flow for
// everyone; the role layer only appears where people differ.
// Shared components, layout config — no codebase fork.
//
// Layout rule: Solo when the owner picked "Just me" (business_size
// solo, or legacy null) AND is still the only member. Picking
// "Me + crew" / "Office + crew" gets the team layout right away
// (invite step included), and a solo owner who adds a teammate
// transforms to the team layout automatically — same data, nothing
// lost, no migration.

import type { BusinessSize } from "@/lib/features";
import type { JobStatus } from "@/lib/types";

export type AppLayout = "solo" | "team";

export function appLayout(opts: {
  businessSize: BusinessSize | null | undefined;
  memberCount: number;
}): AppLayout {
  if (opts.memberCount > 1) return "team";
  if (opts.businessSize === "small_team" || opts.businessSize === "company") {
    return "team";
  }
  return "solo";
}

// Solo Today stage board: the six plain stages a one-person
// business thinks in. Display grouping only — job statuses and the
// team pipeline are unchanged. "Done" (work finished, not yet
// invoiced) sits in Invoice because that's the next action.
export const SOLO_STAGES: { key: string; label: string; statuses: JobStatus[] }[] = [
  { key: "lead", label: "Lead", statuses: ["lead"] },
  { key: "estimate_sent", label: "Estimate sent", statuses: ["quoted"] },
  { key: "won", label: "Won", statuses: ["scheduled"] },
  { key: "in_progress", label: "In progress", statuses: ["in_progress"] },
  { key: "invoice", label: "Invoice", statuses: ["done", "invoiced"] },
  { key: "paid", label: "Paid", statuses: ["paid"] },
];

/** Jobs-list filter key that matches a solo stage tap. */
export function soloStageFilter(stageKey: string): string {
  switch (stageKey) {
    case "estimate_sent":
      return "quoted";
    case "won":
      return "scheduled";
    case "invoice":
      return "invoiced";
    default:
      return stageKey;
  }
}

export interface SoloStageRow {
  key: string;
  label: string;
  count: number;
  valueCents: number;
}

export function soloStageRows(
  jobs: { status: JobStatus; archived: boolean; quoteCents: number }[],
): SoloStageRow[] {
  return SOLO_STAGES.map((stage) => {
    const inStage = jobs.filter(
      (j) => !j.archived && stage.statuses.includes(j.status),
    );
    return {
      key: stage.key,
      label: stage.label,
      count: inStage.length,
      valueCents: inStage.reduce((sum, j) => sum + j.quoteCents, 0),
    };
  }).filter((r) => r.count > 0);
}

// --- One Getting Started checklist -----------------------------------
// Five steps for everyone (Rob, Dec 31, 2026). Team workspaces get
// the invite step added; nobody gets a second checklist. Done state
// is derived from real workspace signals, so progress survives
// devices and skipping a step never blocks the next one.

export type GettingStartedKey =
  | "business"
  | "teammate"
  | "prices"
  | "estimate"
  | "send"
  | "invoice";

export function gettingStartedKeys(teamEnabled: boolean): GettingStartedKey[] {
  return teamEnabled
    ? ["business", "teammate", "prices", "estimate", "send", "invoice"]
    : ["business", "prices", "estimate", "send", "invoice"];
}

export interface GettingStartedSignals {
  businessName: string;
  trade: string;
  memberCount: number;
  guidedSetupCompleted: boolean;
  jobs: { status: JobStatus; quoteCents: number; draftCount: number }[];
  hasInvoice: boolean;
}

const SENT_STATUSES: JobStatus[] = [
  "quoted",
  "scheduled",
  "in_progress",
  "done",
  "invoiced",
  "paid",
];

export function gettingStartedDone(
  signals: GettingStartedSignals,
): Record<GettingStartedKey, boolean> {
  return {
    business: Boolean(signals.businessName.trim() && signals.trade.trim()),
    teammate: signals.memberCount > 1,
    prices: signals.guidedSetupCompleted,
    estimate: signals.jobs.some(
      (j) => j.quoteCents > 0 || j.draftCount > 0 || SENT_STATUSES.includes(j.status),
    ),
    send: signals.jobs.some((j) => SENT_STATUSES.includes(j.status)),
    invoice:
      signals.hasInvoice ||
      signals.jobs.some((j) => j.status === "invoiced" || j.status === "paid"),
  };
}

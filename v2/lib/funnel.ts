// Activation funnel math (pure, testable). Counts come from existing
// tables + system_events, aggregated in Platform Admin only — no
// per-person rows leave the server action.

export interface FunnelCounts {
  signups: number; // accounts rows
  businesses: number; // workspaces rows
  withFirstJob: number; // distinct workspaces with >= 1 job
  withEstimate: number; // distinct workspaces with >= 1 estimate line item
  trialStarted: number; // workspaces with trial_started_at set
  paid: number; // workspaces with an active subscription
}

export interface FunnelStep {
  key: keyof FunnelCounts;
  label: string;
  count: number;
  /** % of the previous step, null for the first step or a 0 base. */
  fromPreviousPct: number | null;
  /** % of signups, null when there are no signups yet. */
  fromSignupsPct: number | null;
}

const LABELS: [keyof FunnelCounts, string][] = [
  ["signups", "Signed up (accounts)"],
  ["businesses", "Business created"],
  ["withFirstJob", "First job created"],
  ["withEstimate", "Estimate drafted"],
  ["trialStarted", "Free trial started"],
  ["paid", "Paid subscription"],
];

function pct(part: number, whole: number): number | null {
  if (!whole || whole <= 0) return null;
  return Math.round((part / whole) * 1000) / 10;
}

export function buildFunnel(counts: FunnelCounts): FunnelStep[] {
  return LABELS.map(([key, label], i) => {
    const count = Math.max(0, counts[key] ?? 0);
    const prev = i === 0 ? null : Math.max(0, counts[LABELS[i - 1][0]] ?? 0);
    return {
      key,
      label,
      count,
      fromPreviousPct: prev === null ? null : pct(count, prev),
      fromSignupsPct: i === 0 ? (count > 0 ? 100 : null) : pct(count, counts.signups),
    };
  });
}

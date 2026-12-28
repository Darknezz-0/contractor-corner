// Quick Estimate pure rules (Rob, Dec 28, 2026). Dependency-free so
// tests import directly. The DB enforces the same rules (migration
// 0018 RLS + cap trigger); these mirror them for the server actions.

export const QUICK_ESTIMATE_OPEN_CAP = 25;

export interface QuickEstimateVisibility {
  creator_account_id: string | null;
}

/** Creator + office see a quick estimate. Other field members never. */
export function canSeeQuickEstimate(
  role: "field" | "office",
  accountId: string,
  estimate: QuickEstimateVisibility,
): boolean {
  return role === "office" || estimate.creator_account_id === accountId;
}

/** Both roles may start one — office goes out on estimates too. */
export function canCreateQuickEstimate(_role: "field" | "office"): boolean {
  return true;
}

/** Approving draft lines is office-only, whoever created them. */
export function canApproveQuickLines(role: "field" | "office"): boolean {
  return role === "office";
}

export function quickEstimateCapReached(openDraftCount: number): boolean {
  return openDraftCount >= QUICK_ESTIMATE_OPEN_CAP;
}

export const QUICK_ESTIMATE_CAP_MESSAGE =
  "You've got 25 open quick estimates. Convert or discard one before starting another.";

export const QUICK_ESTIMATE_FREE_NOTE =
  "A quick estimate doesn't count against your free jobs. Converting it to a job does.";

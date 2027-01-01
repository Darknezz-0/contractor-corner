// Trial choice (Rob approved, Dec 26, 2026): starting the 2-month
// free trial is an explicit, equal-weight choice next to staying on
// the free plan — never automatic, never a lone gold button a new
// owner can tap without registering it as a decision. Pure copy and
// gating logic so the flow is unit-testable; the cards themselves
// live in components/trial-choice.tsx and are shared by onboarding
// (final step, owner only) and Setup → Subscription & Billing.

export type TrialChoice = "trial" | "free";

/** How new a business must be for onboarding to offer the choice. */
export const TRIAL_CHOICE_NEW_BUSINESS_MS = 7 * 86_400_000;

/** localStorage key for the dismissed trial banner (value = note kind). */
export const TRIAL_BANNER_DISMISSED_KEY = "fnd-trial-banner-dismissed";

/**
 * The date a trial started today would end — mirrors startFreeTrial
 * (start + 2 calendar months) so the card can name the end date
 * before the owner commits.
 */
export function trialEndPreview(now: Date = new Date()): Date {
  const ends = new Date(now);
  ends.setMonth(ends.getMonth() + 2);
  return ends;
}

/** "February 26, 2027" — plain, unambiguous, phone-readable. */
export function formatTrialDate(d: Date | string): string {
  const date = typeof d === "string" ? new Date(d) : d;
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

export interface TrialChoiceCardCopy {
  choice: TrialChoice;
  title: string;
  benefits: string[];
  note: string;
}

/**
 * Both cards, equal weight: same shape, same amount of copy. The
 * trial card names its end date up front; the free card says the
 * trial stays available later, so neither reads as the "real" pick.
 */
export function trialChoiceCards(endsLabel: string): TrialChoiceCardCopy[] {
  return [
    {
      choice: "trial",
      title: "Start 2 months free",
      benefits: [
        "Full plan — unlimited jobs",
        "Your whole crew included",
        "Advisor included",
      ],
      note: `No card. Ends ${endsLabel}. Then free plan — no charge.`,
    },
    {
      choice: "free",
      title: "Stay on the free plan",
      benefits: [
        "4 jobs a month, every month",
        "Estimates, invoices and money",
        "No card, nothing to cancel",
      ],
      note: "Start the trial anytime in Setup → Subscription & Billing.",
    },
  ];
}

/** Confirmation line shown right after the owner picks. */
export function trialChoiceConfirmation(
  choice: TrialChoice,
  trialEndsAt?: string | null,
): string {
  if (choice === "trial") {
    const ends = trialEndsAt ? formatTrialDate(trialEndsAt) : "";
    return ends
      ? `You're on the free trial until ${ends} — full plan, no card. Then the free plan, no charge.`
      : "You're on the free trial — full plan, no card. Then the free plan, no charge.";
  }
  return "You're on the free plan — 4 jobs a month. Start the 2-month free trial anytime in Setup → Subscription & Billing.";
}

/**
 * Onboarding offers the choice only to a brand-new business whose
 * owner has not started a trial or subscribed. Existing users are
 * never forced through it retroactively: a started trial, a
 * subscription, or an older business all skip straight past (the
 * banner and Billing still offer the trial there).
 */
export function shouldOfferTrialChoice(input: {
  isOwner: boolean;
  trialStartedAt: string | null;
  subscriptionStatus: string | null;
  businessCreatedAt: string | null;
  now?: number;
}): boolean {
  if (!input.isOwner) return false;
  if (input.trialStartedAt) return false;
  const status = (input.subscriptionStatus ?? "").toLowerCase();
  if (status === "active" || status === "trialing") return false;
  if (!input.businessCreatedAt) return false;
  const created = new Date(input.businessCreatedAt).getTime();
  if (!Number.isFinite(created)) return false;
  const now = input.now ?? Date.now();
  return now - created <= TRIAL_CHOICE_NEW_BUSINESS_MS;
}

/**
 * Banner dismissal is per state (not-started / running / ended):
 * dismissing "start your trial" never nags again in that state, but
 * a real change — trial running, trial ended — may show once more.
 */
export function trialBannerDismissed(
  kind: string,
  dismissedKind: string | null,
): boolean {
  return dismissedKind === kind;
}

// Free-trial banner copy (Rob, Dec 26, 2026: "put a free trial note
// somewhere on site or people may not find it"). The trial is opt-in
// and its start button lives in Setup → Subscription & Billing, so the banner is the
// signpost: not started yet, running (days left), or ended. Paying
// subscribers see nothing. Pure so it is unit-testable.

export interface TrialNoteInput {
  inTrial: boolean;
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  subscriptionStatus: string | null;
}

export interface TrialNote {
  kind: "not-started" | "running" | "ended";
  text: string;
  cta: string;
}

export function trialNote(
  input: TrialNoteInput,
  now: number = Date.now(),
): TrialNote | null {
  const status = (input.subscriptionStatus ?? "").toLowerCase();
  if (status === "active" || status === "trialing") return null;

  if (input.inTrial && input.trialEndsAt) {
    const ends = new Date(input.trialEndsAt).getTime();
    const days = Math.max(0, Math.ceil((ends - now) / 86_400_000));
    return {
      kind: "running",
      text: `Free trial: ${days} day${days === 1 ? "" : "s"} left — full plan, no card needed yet.`,
      cta: "See Billing",
    };
  }

  if (!input.trialStartedAt) {
    return {
      kind: "not-started",
      text: "Your first 2 months can be free — full plan, no card to start.",
      cta: "Start free trial",
    };
  }

  return {
    kind: "ended",
    text: "Free trial ended — you're on the free plan (4 jobs a month).",
    cta: "See plans",
  };
}

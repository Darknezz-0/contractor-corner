// Equal-weight trial choice cards (Rob approved, Dec 26, 2026).
// Shared by onboarding's final step and Setup → Subscription & Billing so the two
// can never drift: same size, same border, same copy shape — the
// trial is a decision the owner makes, not a gold button they tap
// past. Copy lives in lib/trial-choice.ts (unit-tested there).
"use client";

import { ErrBox, PrimaryBtn } from "@/components/ui";
import {
  formatTrialDate,
  trialChoiceCards,
  trialChoiceConfirmation,
  trialEndPreview,
  type TrialChoice,
} from "@/lib/trial-choice";

export function TrialChoiceCards({
  busy,
  error,
  current,
  onPick,
}: {
  busy?: boolean;
  error?: string | null;
  /** Marks the plan they are already on (Billing's free state). */
  current?: TrialChoice | null;
  onPick: (choice: TrialChoice) => void;
}) {
  const cards = trialChoiceCards(formatTrialDate(trialEndPreview()));
  return (
    <div className="trial-choice">
      {cards.map((card) => {
        const isCurrent = current === card.choice;
        return (
          <button
            key={card.choice}
            type="button"
            className={`trial-choice-card${isCurrent ? " trial-choice-current" : ""}`}
            aria-label={
              isCurrent ? `${card.title} — your current plan` : card.title
            }
            aria-pressed={isCurrent || undefined}
            disabled={busy || isCurrent}
            onClick={() => onPick(card.choice)}
          >
            <span className="trial-choice-title">
              {card.title}
              {isCurrent && (
                <span className="trial-choice-badge">Your plan now</span>
              )}
            </span>
            <span className="trial-choice-benefits">
              {card.benefits.map((b) => (
                <span key={b} className="trial-choice-benefit">
                  <span aria-hidden="true" className="trial-choice-check">
                    ✓
                  </span>
                  {b}
                </span>
              ))}
            </span>
            <span className="trial-choice-note">{card.note}</span>
            <span aria-hidden="true" className="trial-choice-go">
              {busy && card.choice === "trial" ? "Starting…" : "›"}
            </span>
          </button>
        );
      })}
      <ErrBox error={error ?? null} />
    </div>
  );
}

/** Confirmation after a pick, then on to Jobs. */
export function TrialChoiceConfirmation({
  choice,
  trialEndsAt,
  onContinue,
}: {
  choice: TrialChoice;
  trialEndsAt?: string | null;
  onContinue: () => void;
}) {
  return (
    <div className="form-stack">
      <p className="notice" role="status" style={{ margin: 0 }}>
        {trialChoiceConfirmation(choice, trialEndsAt)}
      </p>
      <PrimaryBtn ariaLabel="Go to my jobs" onClick={onContinue}>
        Go to my jobs
      </PrimaryBtn>
    </div>
  );
}

// First-run sign-in: account, then a business (claim / create /
// join), then — for the creator only — the one-screen Advisor
// questionnaire and the final trial choice (Rob approved, Dec 26,
// 2026: "Start 2 months free" vs "Stay on the free plan", equal
// weight; the trial is never automatic and existing users are
// never forced through the choice). Ported from the v2 client
// (App.tsx Onboarding),
// wired to the standalone actions. Joiners always start as Field
// (the role picker is gone at join time); the office promotes them
// afterwards in Setup.
"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  claimBusiness,
  createAccount,
  createBusiness,
  getSession,
  joinBusiness,
} from "@/lib/actions/session";
import { useLoad } from "@/components/outbox-context";
import { AdvisorQuestionnaire } from "@/components/advisor";
import { startFreeTrial } from "@/lib/actions/billing";
import {
  TrialChoiceCards,
  TrialChoiceConfirmation,
} from "@/components/trial-choice";
import {
  shouldOfferTrialChoice,
  TRIAL_BANNER_DISMISSED_KEY,
  type TrialChoice,
} from "@/lib/trial-choice";
import { Card, ErrBox, GhostBtn, LogoFull, PrimaryBtn } from "@/components/ui";
import { errText } from "@/lib/helpers";
import type { Role } from "@/lib/types";
import { SIZE_OPTIONS, type BusinessSize } from "@/lib/features";

function RoleSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: Role;
  onChange: (r: Role) => void;
}) {
  return (
    <div>
      <label className="label" htmlFor={id}>
        Your job in the business
      </label>
      <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value as Role)}>
        <option value="office">Office — quotes, invoices, money</option>
        <option value="field">Field — on site: status, photos, notes, costs</option>
      </select>
    </div>
  );
}

export function OnboardingClient({ advisor }: { advisor: boolean }) {
  const router = useRouter();
  const session = useLoad(() => getSession());
  const [name, setName] = useState("");
  const [nameInit, setNameInit] = useState(false);
  const [role, setRole] = useState<Role>("office");
  const [bizName, setBizName] = useState("");
  const [trade, setTrade] = useState("");
  const [businessSize, setBusinessSize] = useState<BusinessSize>("solo");
  const [serviceZip, setServiceZip] = useState("");
  const [code, setCode] = useState("");
  // One error slot per form — an error must only show in the form submitted.
  const [accountError, setAccountError] = useState<string | null>(null);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [choice, setChoice] = useState<"create" | "join" | null>(null);
  const [createdCode, setCreatedCode] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);
  const [copied, setCopied] = useState(false);
  // Final onboarding step: the trial choice, after the questionnaire.
  const [advisorDone, setAdvisorDone] = useState(false);
  const [trialPick, setTrialPick] = useState<{
    choice: TrialChoice;
    trialEndsAt: string | null;
  } | null>(null);
  const [trialBusy, setTrialBusy] = useState(false);
  const [trialError, setTrialError] = useState<string | null>(null);

  const data = session.data;

  useEffect(() => {
    if (data?.suggestedName && !nameInit) {
      setName(data.suggestedName);
      setNameInit(true);
    }
  }, [data, nameInit]);

  useEffect(() => {
    if (data?.stage === "ready" && !advisor) router.replace("/jobs");
  }, [data, advisor, router]);

  const run = async (
    fn: () => Promise<unknown>,
    setError: (e: string | null) => void,
    after?: (result: { inviteCode?: string } | undefined) => void,
  ) => {
    setBusy(true);
    setError(null);
    try {
      const result = (await fn()) as
        | { ok?: boolean; error?: string; alreadyMember?: boolean }
        | undefined;
      if (result && result.ok === false) {
        if (result.alreadyMember) {
          router.replace("/jobs");
          return;
        }
        setError(result.error ?? "Something went wrong. Please try again.");
        return;
      }
      after?.(result as { inviteCode?: string } | undefined);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  if (session.loading) {
    return (
      <div className="onboarding-wrap center">
        <p className="muted">Loading…</p>
      </div>
    );
  }
  if (session.error || !data) {
    return (
      <div className="onboarding-wrap center">
        <p className="error">Couldn&apos;t check your sign-in.</p>
        <div className="mt-3">
          <GhostBtn onClick={() => void session.reload()}>Try again</GhostBtn>
        </div>
      </div>
    );
  }

  // Creator-only questionnaire, right after the business is created,
  // then the final step: how to start (trial vs free plan). The
  // choice is offered only to a new business's owner who has not
  // started a trial — everyone else goes straight to Jobs.
  if (data.stage === "ready" && advisor) {
    const offerChoice = shouldOfferTrialChoice({
      isOwner: data.isOwner,
      trialStartedAt: data.trialStartedAt,
      subscriptionStatus: data.subscriptionStatus,
      businessCreatedAt: data.businessCreatedAt,
    });
    const pickTrialChoice = async (choice: TrialChoice) => {
      if (choice === "free") {
        // They just decided — don't nag them with the banner for it.
        try {
          window.localStorage.setItem(TRIAL_BANNER_DISMISSED_KEY, "not-started");
        } catch {
          // Storage unavailable: the banner stays dismissible there.
        }
        setTrialPick({ choice, trialEndsAt: null });
        return;
      }
      setTrialBusy(true);
      setTrialError(null);
      try {
        const r = await startFreeTrial();
        if (!r.ok) {
          setTrialError(r.error);
          return;
        }
        setTrialPick({ choice, trialEndsAt: r.trialEndsAt });
      } catch (e) {
        setTrialError(errText(e));
      } finally {
        setTrialBusy(false);
      }
    };
    return (
      <div className="onboarding-wrap">
        <LogoFull />
        {trialPick ? (
          <Card>
            <h2 className="section-title" style={{ fontSize: "1.25rem" }}>
              You&apos;re set
            </h2>
            <div className="mt-3">
              <TrialChoiceConfirmation
                choice={trialPick.choice}
                trialEndsAt={trialPick.trialEndsAt}
                onContinue={() => router.push("/jobs")}
              />
            </div>
          </Card>
        ) : advisorDone && offerChoice ? (
          <Card>
            <h2 className="section-title" style={{ fontSize: "1.35rem" }}>
              How do you want to start?
            </h2>
            <p className="mt-1 text-sm muted">
              Either way, no card today — and you can change your mind in
              Setup → Subscription & Billing.
            </p>
            <TrialChoiceCards
              busy={trialBusy}
              error={trialError}
              onPick={(choice) => void pickTrialChoice(choice)}
            />
          </Card>
        ) : (
          <AdvisorQuestionnaire
            onDone={() => {
              if (offerChoice) setAdvisorDone(true);
              else router.push("/jobs");
            }}
          />
        )}
      </div>
    );
  }
  if (data.stage === "ready" && !createdCode && !joined) return null; // redirecting to /jobs

  if (createdCode) {
    // Solo picked no crew (Chris/Rob, Dec 26, 2026): don't lead
    // with "Invite your crew" when team invites are off. Solo gets
    // customer -> job -> price book, plus where the one-tap team
    // switch lives if they hire help later.
    const solo = businessSize === "solo";
    return (
      <div className="onboarding-wrap">
        <LogoFull />
        <Card>
          <h2 className="section-title" style={{ fontSize: "1.25rem" }}>You&apos;re set up — next steps</h2>
          <p className="mt-1 text-sm muted">
            {solo
              ? "You're set up Just me — one flow, no crew invites to send. Your Getting Started checklist on Today walks the rest, in any order:"
              : "You're the office: jobs, estimates, invoices and money are yours. Three quick things, in any order:"}
          </p>
          <div className="mt-3 form-stack">
            {solo ? (
              <>
                <div>
                  <p className="text-sm" style={{ fontWeight: 600, margin: 0 }}>1. Start your first estimate</p>
                  <p className="mt-1 text-sm muted">Photo, talk, or type — no customer or job needed to start.</p>
                </div>
                <div>
                  <p className="text-sm" style={{ fontWeight: 600, margin: 0 }}>2. Check your prices</p>
                  <p className="mt-1 text-sm muted">Markup and starter price book, edited to yours.</p>
                </div>
              </>
            ) : (
              <>
                <div>
                  <p className="text-sm" style={{ fontWeight: 600, margin: 0 }}>1. Invite your crew</p>
                  <p className="mt-1 text-sm muted">
                    They sign up, tap “I&apos;m joining my crew”, and enter this code. They see
                    their jobs only — never the money.
                  </p>
                  <p className="mt-2"><span className="invite-code">{createdCode}</span></p>
                  <div className="mt-2 row-wrap">
                    <GhostBtn
                      ariaLabel="Copy invite code"
                      onClick={() => {
                        void navigator.clipboard?.writeText(createdCode).then(() => setCopied(true)).catch(() => undefined);
                      }}
                    >
                      {copied ? "Copied ✓" : "Copy code"}
                    </GhostBtn>
                    {typeof navigator !== "undefined" && "share" in navigator && (
                      <GhostBtn
                        ariaLabel="Share invite code"
                        onClick={() => void navigator.share({ text: `Join our crew on FieldNDesk — invite code ${createdCode}` }).catch(() => undefined)}
                      >
                        Share code
                      </GhostBtn>
                    )}
                  </div>
                </div>
                <div>
                  <p className="text-sm" style={{ fontWeight: 600, margin: 0 }}>2. Create your first job</p>
                  <p className="mt-1 text-sm muted">A lead is just a name, a job, and an address.</p>
                </div>
              </>
            )}
            <div>
              <p className="text-sm" style={{ fontWeight: 600, margin: 0 }}>3. Check your starter price book</p>
              <p className="mt-1 text-sm muted">Example prices for your trade are in Prices — edit them to yours.</p>
            </div>
            {solo && (
              <p className="text-sm muted" style={{ margin: 0 }}>
                Hire help later? Setup → Team &amp; invite code turns team invites on
                in one tap — helpers see only their jobs, never the money, and it
                doesn&apos;t change the price.
              </p>
            )}
            <PrimaryBtn ariaLabel="Go to my jobs" onClick={() => { window.location.href = "/onboarding?advisor=1"; }}>
              Continue
            </PrimaryBtn>
          </div>
        </Card>
      </div>
    );
  }

  if (joined) {
    return (
      <div className="onboarding-wrap">
        <LogoFull />
        <Card>
          <h2 className="section-title" style={{ fontSize: "1.25rem" }}>Welcome to the crew</h2>
          <p className="mt-1 text-sm muted">
            You&apos;re in as field. You&apos;ll see the jobs the office assigns — talk through
            the work, add photos and notes, and the office handles estimates and money. No
            jobs yet? That just means the office hasn&apos;t added one for you.
          </p>
          <div className="mt-3">
            <PrimaryBtn ariaLabel="See my jobs" onClick={() => router.push("/jobs")}>
              See my jobs
            </PrimaryBtn>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="onboarding-wrap">
      <LogoFull />
      <p className="mt-3 center text-sm muted">Quote to cash, field + office in sync</p>

      {data.stage === "no_account" ? (
        <Card>
          <h2 className="section-title" style={{ fontSize: "1.25rem" }}>First, who are you?</h2>
          <p className="mt-1 text-sm muted">
            Your name goes on the work you do here — job history, notes, invoices — so the
            whole team can see who did what. You&apos;re signed in with your own account; nobody
            else can act as you.
          </p>
          <form
            className="mt-3 form-stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim()) {
                setAccountError("Enter your name — it's how your team will know your work.");
                return;
              }
              void run(() => createAccount({ displayName: name }), setAccountError, () => void session.reload());
            }}
          >
            <div>
              <label className="label" htmlFor="onb-name">Your name</label>
              <input
                id="onb-name"
                className="input"
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                autoComplete="name"
              />
            </div>
            <ErrBox error={accountError} />
            <PrimaryBtn submit ariaLabel="Create my account" disabled={busy}>
              {busy ? "Saving…" : "Continue"}
            </PrimaryBtn>
          </form>
        </Card>
      ) : (
        <div style={{ display: "grid", gap: "1rem", marginTop: "1.25rem" }}>
          <div className="center">
            <p style={{ margin: 0, fontSize: "1.25rem", fontWeight: 700 }}>
              Welcome, {data.accountName}.
            </p>
            <p className="muted" style={{ margin: "0.35rem 0 0", fontSize: "1rem", lineHeight: 1.45 }}>
              Let&apos;s connect you to your business.
            </p>
          </div>

          {data.claimableBusinessName != null && (
            <Card>
              <h2 className="section-title" style={{ fontSize: "1.25rem" }}>Your business is already here</h2>
              <p className="mt-1 text-sm muted">
                “{data.claimableBusinessName || "Your business"}” and its customers, jobs
                and money were saved before sign-in existed. Claim it and everything carries
                over — nothing is lost.
              </p>
              <div className="mt-3 form-stack">
                <RoleSelect id="claim-role" value={role} onChange={setRole} />
                <ErrBox error={claimError} />
                <PrimaryBtn
                  ariaLabel="Claim this business as mine"
                  disabled={busy}
                  onClick={() => void run(() => claimBusiness({ role }), setClaimError, () => router.push("/jobs"))}
                >
                  {busy ? "Claiming…" : "Claim this business"}
                </PrimaryBtn>
              </div>
            </Card>
          )}

          {choice === null && (
            <>
              <h2 className="center" style={{ fontSize: "1.35rem", margin: 0, lineHeight: 1.3, fontWeight: 700 }}>
                Are you the owner, or joining a crew?
              </h2>
              <button
                type="button"
                aria-label="I own the business"
                onClick={() => setChoice("create")}
                style={{ textAlign: "left", background: "linear-gradient(180deg, #e0ba45, #b8921f)", border: "1px solid var(--accent-deep)", borderRadius: "999px", padding: "1rem 1.4rem", minHeight: "64px", color: "#1a1405", cursor: "pointer", width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "1rem", boxShadow: "0 4px 14px rgba(201,162,39,0.25)" }}
              >
                <span>
                  <span style={{ display: "block", fontSize: "1.15rem", fontWeight: 700, lineHeight: 1.25 }}>
                    I own the business
                  </span>
                  <span style={{ display: "block", fontSize: "0.9rem", lineHeight: 1.35, opacity: 0.85 }}>
                    Office: jobs, estimates, money, invite crew
                  </span>
                </span>
                <span aria-hidden="true" style={{ fontSize: "1.4rem", fontWeight: 700, lineHeight: 1 }}>›</span>
              </button>
              <button
                type="button"
                aria-label="I'm joining my crew"
                onClick={() => setChoice("join")}
                style={{ textAlign: "left", background: "transparent", border: "2px solid var(--accent)", borderRadius: "999px", padding: "1rem 1.4rem", minHeight: "64px", color: "var(--text)", cursor: "pointer", width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "1rem" }}
              >
                <span>
                  <span style={{ display: "block", fontSize: "1.15rem", fontWeight: 700, lineHeight: 1.25 }}>
                    I&apos;m joining my crew
                  </span>
                  <span className="muted" style={{ display: "block", fontSize: "0.9rem", lineHeight: 1.35 }}>
                    Field: my jobs, photos, notes — invite code needed
                  </span>
                </span>
                <span aria-hidden="true" style={{ fontSize: "1.4rem", fontWeight: 700, lineHeight: 1, color: "var(--accent)" }}>›</span>
              </button>
            </>
          )}

          {choice === "create" && (
          <Card>
            <button type="button" className="link-btn" aria-label="Back to the two choices" onClick={() => setChoice(null)}>
              ← Back
            </button>
            <h2 className="section-title mt-2" style={{ fontSize: "1.25rem" }}>Set up my business</h2>
            <form
              className="mt-3 form-stack"
              onSubmit={(e) => {
                e.preventDefault();
                if (!bizName.trim()) {
                  setCreateError("Give the business a name.");
                  return;
                }
                void run(
                  () => createBusiness({ businessName: bizName, trade, role: "office", businessSize, serviceZip }),
                  setCreateError,
                  (r) => setCreatedCode(r?.inviteCode || "See Setup"),
                );
              }}
            >
              <div>
                <label className="label" htmlFor="onb-biz">Business name</label>
                <input
                  id="onb-biz"
                  className="input"
                  maxLength={120}
                  value={bizName}
                  onChange={(e) => setBizName(e.target.value)}
                  placeholder="e.g. Smith Handyman Services LLC"
                />
              </div>
              <div>
                <label className="label" htmlFor="onb-trade">Trade</label>
                <input
                  id="onb-trade"
                  className="input"
                  maxLength={80}
                  value={trade}
                  onChange={(e) => setTrade(e.target.value)}
                  placeholder="Handyman / home repair"
                  list="onb-trades"
                />
                <datalist id="onb-trades">
                  <option value="Handyman / home repair" />
                  <option value="Lawn care / landscaping" />
                  <option value="Cleaning" />
                  <option value="Junk removal / hauling" />
                  <option value="General contracting" />
                </datalist>
                <p className="mt-1 text-xs muted">
                  We&apos;ll start your price book with example items for your trade — edit the
                  prices anytime in Prices.
                </p>
              </div>
              <div>
                <label className="label" htmlFor="onb-zip">Service ZIP (optional)</label>
                <input
                  id="onb-zip"
                  className="input"
                  maxLength={10}
                  inputMode="numeric"
                  autoComplete="postal-code"
                  value={serviceZip}
                  onChange={(e) => setServiceZip(e.target.value)}
                  placeholder="e.g. 64106"
                />
                <p className="mt-1 text-xs muted">
                  Prices your area for suggested estimate lines. Change it anytime in
                  Setup → Advisor.
                </p>
              </div>
              <div>
                <span className="label">Who uses the app?</span>
                {SIZE_OPTIONS.map((opt) => (
                  <label key={opt.value} className="toggle-row" style={{ cursor: "pointer" }}>
                    <input
                      type="radio"
                      name="onb-size"
                      value={opt.value}
                      checked={businessSize === opt.value}
                      onChange={() => setBusinessSize(opt.value)}
                    />
                    <span>
                      <strong className="text-sm">{opt.label}</strong>
                      <span className="text-xs muted" style={{ display: "block" }}>{opt.description}</span>
                    </span>
                  </label>
                ))}
                <p className="mt-1 text-xs muted">
                  Not sure? Pick the closest. Grow later? Switch anytime in Setup —
                  nothing is lost, and it doesn&apos;t change the price.
                </p>
              </div>
              <ErrBox error={createError} />
              <PrimaryBtn submit ariaLabel="Create my business" disabled={busy}>
                {busy ? "Creating…" : "Create business"}
              </PrimaryBtn>
            </form>
          </Card>
          )}

          {choice === "join" && (
          <Card>
            <button type="button" className="link-btn" aria-label="Back to the two choices" onClick={() => setChoice(null)}>
              ← Back
            </button>
            <h2 className="section-title mt-2" style={{ fontSize: "1.25rem" }}>Join my crew</h2>
            <p className="mt-1 text-sm muted">
              Joining a team? The owner finds the invite code in Setup and reads it to you.
              You&apos;ll join as field: your jobs, photos and notes — no money screens. The office can promote you after.
            </p>
            <form
              className="mt-3 form-stack"
              onSubmit={(e) => {
                e.preventDefault();
                if (!code.trim()) {
                  setJoinError("Enter the invite code from the business owner.");
                  return;
                }
                void run(() => joinBusiness({ inviteCode: code }), setJoinError, () => setJoined(true));
              }}
            >
              <div>
                <label className="label" htmlFor="onb-code">Invite code</label>
                <input
                  id="onb-code"
                  className="input"
                  maxLength={20}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="ABC123"
                  autoCapitalize="characters"
                />
              </div>
              <ErrBox error={joinError} />
              <PrimaryBtn submit ariaLabel="Join this business" disabled={busy}>
                {busy ? "Joining…" : "Join business"}
              </PrimaryBtn>
            </form>
          </Card>
          )}
        </div>
      )}
    </div>
  );
}

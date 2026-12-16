// First-run sign-in: account, then a business (claim / create /
// join), then — for the creator only — the one-screen Advisor
// questionnaire. Ported from the v2 client (App.tsx Onboarding),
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
import { Card, ErrBox, GhostBtn, LogoFull, PrimaryBtn } from "@/components/ui";
import { errText } from "@/lib/helpers";
import type { Role } from "@/lib/types";
import type { BusinessSize } from "@/lib/features";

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
  const [code, setCode] = useState("");
  // One error slot per form — an error must only show in the form submitted.
  const [accountError, setAccountError] = useState<string | null>(null);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
    after?: () => void,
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
      after?.();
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

  // Creator-only questionnaire, right after the business is created.
  if (data.stage === "ready" && advisor) {
    return (
      <div className="onboarding-wrap">
        <LogoFull />
        <AdvisorQuestionnaire onDone={() => router.push("/jobs")} />
      </div>
    );
  }
  if (data.stage === "ready") return null; // redirecting to /jobs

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
        <div className="mt-6" style={{ display: "grid", gap: "1rem" }}>
          <p className="text-sm muted" style={{ margin: 0 }}>
            Welcome, <strong style={{ color: "var(--text)" }}>{data.accountName}</strong>.
            Now connect your account to a business. Everything you see from here on belongs
            to that business only — other businesses can&apos;t see it, and you can&apos;t see theirs.
          </p>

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

          <Card>
            <h2 className="section-title" style={{ fontSize: "1.25rem" }}>Start a new business</h2>
            <form
              className="mt-3 form-stack"
              onSubmit={(e) => {
                e.preventDefault();
                if (!bizName.trim()) {
                  setCreateError("Give the business a name.");
                  return;
                }
                void run(
                  () => createBusiness({ businessName: bizName, trade, role, businessSize }),
                  setCreateError,
                  () => router.push("/onboarding?advisor=1"),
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
                <label className="label" htmlFor="onb-size">Business size</label>
                <select
                  id="onb-size"
                  className="input"
                  value={businessSize}
                  onChange={(e) => setBusinessSize(e.target.value as BusinessSize)}
                >
                  <option value="solo">Solo — just me</option>
                  <option value="small_team">Small team — me plus helpers</option>
                  <option value="company">Company — office + crews</option>
                </select>
                <p className="mt-1 text-xs muted">
                  The app shapes itself to fit: solo hides team and approval screens. Change
                  anything later in Setup → Features.
                </p>
              </div>
              <RoleSelect id="new-role" value={role} onChange={setRole} />
              <ErrBox error={createError} />
              <PrimaryBtn submit ariaLabel="Create my business" disabled={busy}>
                {busy ? "Creating…" : "Create business"}
              </PrimaryBtn>
            </form>
          </Card>

          <Card>
            <h2 className="section-title" style={{ fontSize: "1.25rem" }}>Join a business</h2>
            <p className="mt-1 text-sm muted">
              Joining a team? The owner finds the invite code in Setup and reads it to you.
              You&apos;ll join as Field — the office can promote you after.
            </p>
            <form
              className="mt-3 form-stack"
              onSubmit={(e) => {
                e.preventDefault();
                if (!code.trim()) {
                  setJoinError("Enter the invite code from the business owner.");
                  return;
                }
                void run(() => joinBusiness({ inviteCode: code }), setJoinError, () => router.push("/jobs"));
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
        </div>
      )}
    </div>
  );
}

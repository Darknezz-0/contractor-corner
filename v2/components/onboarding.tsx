// First-run sign-in: account, then ONE question — "Creating a
// business, or joining your crew?" (two-door onboarding, Dec 15 2026).
// Creating makes you the owner with the office view (money included);
// solo operators use the same door. Joining by invite code always
// starts as Field (own jobs, no money); the office promotes later in
// Setup. Roles are decided on the server (lib/actions/session.ts),
// never picked here. After creating, the creator gets the one-screen
// Advisor questionnaire.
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

type Door = "create" | "join";

function DoorButton({
  title,
  blurb,
  onClick,
}: {
  title: string;
  blurb: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="card"
      style={{
        display: "block",
        width: "100%",
        textAlign: "left",
        cursor: "pointer",
        color: "var(--text)",
        padding: "1.25rem",
      }}
    >
      <span className="section-title" style={{ fontSize: "1.25rem", display: "block" }}>
        {title}
      </span>
      <span className="mt-1 text-sm muted" style={{ display: "block" }}>
        {blurb}
      </span>
    </button>
  );
}

export function OnboardingClient({ advisor }: { advisor: boolean }) {
  const router = useRouter();
  const session = useLoad(() => getSession());
  const [name, setName] = useState("");
  const [nameInit, setNameInit] = useState(false);
  const [door, setDoor] = useState<Door | null>(null);
  const [bizName, setBizName] = useState("");
  const [trade, setTrade] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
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

  const run = async (fn: () => Promise<unknown>, after?: () => void) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      after?.();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const pickDoor = (d: Door | null) => {
    setDoor(d);
    setError(null);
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
                setError("Enter your name — it's how your team will know your work.");
                return;
              }
              void run(() => createAccount({ displayName: name }), () => void session.reload());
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
            <ErrBox error={error} />
            <PrimaryBtn submit ariaLabel="Create my account" disabled={busy}>
              {busy ? "Saving…" : "Continue"}
            </PrimaryBtn>
          </form>
        </Card>
      ) : (
        <div className="mt-6" style={{ display: "grid", gap: "1rem" }}>
          <p className="text-sm muted" style={{ margin: 0 }}>
            Welcome, <strong style={{ color: "var(--text)" }}>{data.accountName}</strong>.
          </p>

          {data.claimableBusinessName != null && door === null && (
            <Card>
              <h2 className="section-title" style={{ fontSize: "1.25rem" }}>Your business is already here</h2>
              <p className="mt-1 text-sm muted">
                “{data.claimableBusinessName || "Your business"}” and its customers, jobs
                and money were saved before sign-in existed. Claim it and everything carries
                over — nothing is lost.
              </p>
              <div className="mt-3 form-stack">
                <ErrBox error={error} />
                <PrimaryBtn
                  ariaLabel="Claim this business as mine"
                  disabled={busy}
                  onClick={() => void run(() => claimBusiness(), () => router.push("/jobs"))}
                >
                  {busy ? "Claiming…" : "Claim this business"}
                </PrimaryBtn>
              </div>
            </Card>
          )}

          {door === null && (
            <>
              <h2 className="section-title center" style={{ fontSize: "1.4rem", margin: 0 }}>
                Creating a business, or joining your crew?
              </h2>
              <DoorButton
                title="Creating a business"
                blurb="It's your business — you run it, see everything, and invite your crew when you're ready. Working solo? This is your door too."
                onClick={() => pickDoor("create")}
              />
              <DoorButton
                title="Joining your crew"
                blurb="Your business already uses Field-N-Desk. Enter the invite code they gave you and you'll see your jobs."
                onClick={() => pickDoor("join")}
              />
            </>
          )}

          {door === "create" && (
            <Card>
              <h2 className="section-title" style={{ fontSize: "1.25rem" }}>Creating a business</h2>
              <p className="mt-1 text-sm muted">
                You&apos;ll run this business here — quotes, invoices, money, the works — and
                invite your crew from Setup whenever you&apos;re ready.
              </p>
              <form
                className="mt-3 form-stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!bizName.trim()) {
                    setError("Give the business a name.");
                    return;
                  }
                  void run(
                    () => createBusiness({ businessName: bizName, trade }),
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
                  />
                </div>
                <ErrBox error={error} />
                <PrimaryBtn submit ariaLabel="Create my business" disabled={busy}>
                  {busy ? "Creating…" : "Create business"}
                </PrimaryBtn>
              </form>
              <p className="mt-3 text-sm muted center">
                Joining a crew instead?{" "}
                <button type="button" className="link-btn" style={{ fontSize: "inherit", fontFamily: "inherit", textTransform: "none", letterSpacing: "normal", color: "var(--accent-bright, var(--text))" }} onClick={() => pickDoor("join")}>
                  Enter your invite code
                </button>
              </p>
            </Card>
          )}

          {door === "join" && (
            <Card>
              <h2 className="section-title" style={{ fontSize: "1.25rem" }}>Joining your crew</h2>
              <p className="mt-1 text-sm muted">
                The owner finds the invite code in Setup and reads it to you. You&apos;ll see
                your own jobs — status, photos, notes — and the office handles the money side.
              </p>
              <form
                className="mt-3 form-stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!code.trim()) {
                    setError("Enter the invite code from the business owner.");
                    return;
                  }
                  void run(() => joinBusiness({ inviteCode: code }), () => router.push("/jobs"));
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
                <ErrBox error={error} />
                <PrimaryBtn submit ariaLabel="Join this business" disabled={busy}>
                  {busy ? "Joining…" : "Join business"}
                </PrimaryBtn>
              </form>
              <p className="mt-3 text-sm muted center">
                No code? If it&apos;s your business,{" "}
                <button type="button" className="link-btn" style={{ fontSize: "inherit", fontFamily: "inherit", textTransform: "none", letterSpacing: "normal", color: "var(--accent-bright, var(--text))" }} onClick={() => pickDoor("create")}>
                  create it instead
                </button>
                .
              </p>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}

// Setup tab — ported from the v2 client (App.tsx SetupView) and
// extended with the standalone-only screens: Advisor preferences +
// alerts, the sync-conflict review surface, and Billing (Stripe test
// mode only). Connected services show the HUMAN provider labels from
// getState().providers — never the raw adapter names.
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { SupportChat } from "@/components/support-chat";
import { useRouter } from "next/navigation";
import { signOut } from "@/lib/actions/auth";
import { getBillingStatus, openBillingPortal, startFreeTrial, startSubscriptionCheckout } from "@/lib/actions/billing";
import { exportData } from "@/lib/actions/money";
import { deleteAccount } from "@/lib/actions/account";
import { regenerateInviteCode, removeMember, setMemberRole, updateFeatures, updateWorkspace } from "@/lib/actions/state";
import { getState } from "@/lib/actions/state";
import { getSyncStatus, listSyncConflicts, resolveSyncConflict } from "@/lib/actions/sync";
import { useLoad, useOutbox } from "@/components/outbox-context";
import { AdvisorAlertsSection, AdvisorPreferencesSection } from "@/components/advisor";
import { GuidedAdvisorSetup } from "@/components/guided-advisor-setup";
import { Card, CCMark, ErrBox, GhostBtn, PrimaryBtn, Section } from "@/components/ui";
import { TrialChoiceCards } from "@/components/trial-choice";
import { trialChoiceConfirmation } from "@/lib/trial-choice";
import { downloadTextFile, errText, STATUS_LABEL, todayStr } from "@/lib/helpers";
import type { Role, SyncConflict } from "@/lib/types";
import {
  FEATURE_DEFS,
  presetForSize,
  withTeamEnabled,
  type BusinessSize,
  type WorkspaceFeatures,
  SIZE_OPTIONS,
} from "@/lib/features";
import { HeadingIcon } from "@/components/heading-icon";

export type SetupSectionId =
  | "account" | "features" | "team" | "advisor" | "billing" | "data" | "help";

const SETUP_SECTIONS: { id: SetupSectionId; title: string; desc: string }[] = [
  { id: "account", title: "Account & business", desc: "Who you are, your business name and trade." },
  { id: "features", title: "Features", desc: "Turn parts of the app on or off to fit your business." },
  { id: "team", title: "Team & invite code", desc: "Who can get in, and the code they join with." },
  { id: "advisor", title: "Advisor", desc: "What the Advisor watches for, and its alerts for you to answer." },
  { id: "billing", title: "Subscription & Billing", desc: "Your FieldNDesk plan, trial, and payment." },
  { id: "data", title: "Data & sync", desc: "Offline captures waiting to sync, conflicts, and connected services." },
  { id: "help", title: "Help", desc: "How FieldNDesk works, in plain words." },
];

export function SetupView({ section }: { section?: SetupSectionId }) {
  const router = useRouter();
  const { pendingCount, syncNow, syncing, lastSyncError } = useOutbox();
  const stateLoad = useLoad(() => getState());
  const state = stateLoad.data;
  const sync = useLoad(() => getSyncStatus());
  const [biz, setBiz] = useState("");
  const [trade, setTrade] = useState("");
  const [formInit, setFormInit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [teamBusy, setTeamBusy] = useState(false);

  // Fill the business form once the workspace loads (never overwrite
  // edits in progress).
  useEffect(() => {
    if (!formInit && state) {
      setBiz(state.businessName);
      setTrade(state.trade);
      setFormInit(true);
    }
  }, [formInit, state]);

  const isOffice = state?.role === "office";
  const visibleSections = SETUP_SECTIONS.filter((sec) => {
    // Team stays listed even when the Solo preset has it off — the
    // section page is where a solo owner turns invites on in one tap.
    if (sec.id === "advisor") return !!state?.features.advisorAlerts;
    if (sec.id === "billing") return isOffice;
    return true;
  });
  const activeSection = section
    ? visibleSections.find((sec) => sec.id === section)
    : undefined;

  const saveWs = async () => {
    setError(null);
    setSaved(false);
    try {
      await updateWorkspace({ businessName: biz, trade });
      setSaved(true);
      void stateLoad.reload();
    } catch (e) {
      setError(errText(e));
    }
  };

  // One-tap Solo -> Small team (see lib/features withTeamEnabled).
  const enableTeam = async () => {
    if (!state) return;
    setTeamBusy(true);
    setError(null);
    try {
      await updateFeatures({
        features: withTeamEnabled(state.features),
        businessSize: "small_team",
      });
      void stateLoad.reload();
    } catch (e) {
      setError(errText(e));
    } finally {
      setTeamBusy(false);
    }
  };

  const regen = async () => {
    setError(null);
    try {
      await regenerateInviteCode();
      void stateLoad.reload();
    } catch (e) {
      setError(errText(e));
    }
  };

  const setRole = async (accountId: string, role: Role) => {
    setError(null);
    try {
      await setMemberRole({ accountId, role });
      void stateLoad.reload();
    } catch (e) {
      setError(errText(e));
    }
  };

  const remove = async (accountId: string) => {
    setError(null);
    try {
      await removeMember({ accountId });
      void stateLoad.reload();
    } catch (e) {
      setError(errText(e));
    }
  };

  const doExport = async () => {
    setExportBusy(true);
    setError(null);
    try {
      const r = await exportData();
      const stamp = todayStr();
      downloadTextFile(`fieldndesk-customers-${stamp}.csv`, r.customersCsv);
      downloadTextFile(`fieldndesk-jobs-${stamp}.csv`, r.jobsCsv);
      downloadTextFile(`fieldndesk-money-${stamp}.csv`, r.moneyCsv);
      setExportNote("Three spreadsheets downloaded: customers, jobs, and the money ledger.");
    } catch (e) {
      setError(errText(e));
    } finally {
      setExportBusy(false);
    }
  };

  // Legacy deep links from the one-page Setup (#billing, #help,
  // #sync, #sync-conflicts) and Stripe returns (?billing=...) land
  // on the matching section page now.
  useEffect(() => {
    if (section || typeof window === "undefined") return;
    const hash = window.location.hash;
    const billingParam = new URLSearchParams(window.location.search).get("billing");
    if (billingParam) {
      router.replace(`/setup/billing?billing=${encodeURIComponent(billingParam)}`);
    } else if (hash === "#billing" || hash === "#help" || hash === "#account" ||
               hash === "#features" || hash === "#team" || hash === "#advisor") {
      router.replace(`/setup/${hash.slice(1)}`);
    } else if (hash.startsWith("#sync")) {
      router.replace(`/setup/data${hash}`);
    }
  }, [section, router]);

  // On Data & sync, honor #sync / #sync-conflicts anchors.
  useEffect(() => {
    if (section !== "data" || typeof window === "undefined") return;
    const hash = window.location.hash;
    if (!hash.startsWith("#sync")) return;
    const t = setTimeout(
      () => document.getElementById(hash.slice(1))?.scrollIntoView({ block: "start" }),
      150,
    );
    return () => clearTimeout(t);
  }, [section]);

  const providerRows: { label: string; value: string; note: string }[] = state
    ? [
        {
          label: "Photo & file storage",
          value: state.providers.storage,
          note: "Photos are stored securely in FieldNDesk and tied to their job.",
        },
        {
          label: "Payments",
          value: state.providers.payments,
          note: "Payments are recorded by hand — cash, check, or card in person.",
        },
        {
          label: "Customer texts",
          value: state.providers.sms,
          note: "Texts are drafted for you to review and send from your own phone.",
        },
        {
          label: "Advisor",
          value: state.providers.ai,
          note: "Advisor drafts always wait for office approval, and prices are never invented.",
        },
      ]
    : [];

  if (stateLoad.loading) {
    return <p className="center muted" style={{ padding: "2.5rem 0" }}>Loading setup…</p>;
  }
  if (stateLoad.error || !state) {
    return (
      <div className="center" style={{ padding: "2.5rem 0" }}>
        <p className="error">Setup didn&apos;t load.</p>
        <div className="mt-3">
          <GhostBtn onClick={() => void stateLoad.reload()}>Try again</GhostBtn>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="mt-4" style={{ display: "flex", justifyContent: "center" }}>
        <CCMark size={54} />
      </div>
      {section ? (
        <>
          <Link href="/setup" className="setup-back" aria-label="Back to Setup menu">
            ← Setup
          </Link>
          <h2 className="page-title" style={{ marginTop: "0.25rem" }}>
            <HeadingIcon title={activeSection?.title ?? "Setup"} />
            {activeSection?.title ?? "Setup"}
          </h2>
          {activeSection && <p className="page-subtitle">{activeSection.desc}</p>}
        </>
      ) : (
        <>
          <h2 className="page-title" style={{ marginTop: "0.5rem" }}><HeadingIcon icon="gear" />Setup</h2>
          <p className="page-subtitle">Pick a section. Everything saves as you go or when you tap Save.</p>
        </>
      )}
      <ErrBox error={error} />

      {!section && (
        <nav aria-label="Setup sections">
          <ul className="list setup-menu">
            {visibleSections.map((sec) => (
              <li key={sec.id}>
                <Link href={`/setup/${sec.id}`} className="setup-menu-item">
                  <span>
                    <span className="section-title" style={{ display: "block" }}>{sec.title}</span>
                    <span className="text-sm muted" style={{ display: "block", marginTop: "0.125rem" }}>
                      {sec.id === "team" && state && !state.features.team
                        ? "You're set up Just me — turn on team invites here if you hire help."
                        : sec.desc}
                    </span>
                  </span>
                  <span aria-hidden className="setup-menu-chevron">›</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {section && !activeSection && (
        <Card>
          <p className="text-sm" style={{ margin: 0 }}>
            This part of Setup isn&apos;t available for your account.
          </p>
          <div className="mt-2">
            <Link href="/setup" className="setup-back">← Back to Setup</Link>
          </div>
        </Card>
      )}

      {section === "account" && (<>
        <p className="section-title" style={{ fontSize: "1rem" }}>Your account</p>
        <Card>
          <p className="text-sm" style={{ margin: 0 }}>
            Signed in as <strong>{state?.accountName}</strong> ·{" "}
            {state?.role === "field" ? "Field" : "Office"}
            {state?.isOwner ? " · Business owner" : ""}
          </p>
          {state && (
            <p className="mt-1 text-xs muted" style={{ marginBottom: 0 }}>
              {state.isPaid
                ? "Subscription active — unlimited jobs."
                : `Free plan: ${state.jobsThisMonth} of ${state.freeJobLimit} jobs used this month.`}
            </p>
          )}
        </Card>
        <p className="section-title" style={{ fontSize: "1rem", marginTop: "1rem" }}>Your business</p>
        <Card>
          {isOffice ? (
            <form
              className="form-stack"
              onSubmit={(e) => {
                e.preventDefault();
                setSaved(false);
                void saveWs();
              }}
            >
              <div>
                <label className="label" htmlFor="ws-name">Business name</label>
                <input id="ws-name" className="input" maxLength={120} value={biz} onChange={(e) => setBiz(e.target.value)} placeholder="e.g. Smith Handyman Services LLC" />
              </div>
              <div>
                <label className="label" htmlFor="ws-trade">Trade</label>
                <input id="ws-trade" className="input" maxLength={80} value={trade} onChange={(e) => setTrade(e.target.value)} placeholder="Handyman / home repair" />
                <p className="text-xs muted">What kind of work you do — handyman, lawn care, cleaning. The Advisor uses it to know what materials a job like yours usually needs.</p>
              </div>
              <div className="row-wrap">
                <PrimaryBtn submit ariaLabel="Save business details">Save</PrimaryBtn>
                {saved && <span className="text-sm ok-text" role="status">Saved ✓</span>}
              </div>
            </form>
          ) : (
            <p className="text-sm" style={{ margin: 0 }}>
              <strong>{state?.businessName || "Your business"}</strong>
              {state?.trade ? ` · ${state.trade}` : ""} — the office keeps the business
              details up to date.
            </p>
          )}
        </Card>
      </>)}

      {section === "features" && (<>
        <FeaturesSection
          features={state.features}
          businessSize={state.businessSize}
          isOffice={isOffice}
          onSaved={() => void stateLoad.reload()}
          onError={setError}
        />
      </>)}

      {section === "team" && !state.features.team && (
        <Card>
          <p className="section-title" style={{ fontSize: "1rem" }}>You&apos;re set up Just me</p>
          <p className="mt-1 text-sm muted">
            Team invites are off, so there&apos;s no invite code to give anyone yet —
            that&apos;s normal for Just me, and nothing is broken. Hiring help? One tap
            switches you to Me + crew: your invite code appears right here, helpers
            join as Field and see only their jobs (never the money), and estimate
            items they add wait for your approval. It doesn&apos;t change the price,
            your jobs and settings stay as they are, and you can switch back anytime
            in Setup → Features.
          </p>
          {isOffice ? (
            <div className="mt-3">
              <PrimaryBtn
                ariaLabel="Turn on team invites and show my invite code"
                disabled={teamBusy}
                onClick={() => void enableTeam()}
              >
                {teamBusy ? "Turning on team…" : "Add a teammate — turn on team invites"}
              </PrimaryBtn>
            </div>
          ) : (
            <p className="mt-2 text-sm muted">
              The office can turn team invites on here.
            </p>
          )}
        </Card>
      )}

      {section === "team" && state.features.team && (<>
        <p className="mb-2 text-sm muted">
          Only people with an account in this business can see its jobs. A teammate opens the
          app, makes their account, and joins with the invite code — they never see another
          business&apos;s work, and you never see theirs. Joiners always start as Field; the
          office promotes them here.
        </p>
        <Card>
          <p className="section-title" style={{ fontSize: "1rem" }}>Invite code</p>
          <div className="mt-2 row-wrap">
            <span className="invite-code">{state?.inviteCode || "——————"}</span>
            <GhostBtn
              ariaLabel="Copy the invite code"
              onClick={() => {
                void navigator.clipboard?.writeText(state?.inviteCode ?? "").catch(() => undefined);
                setCopied(true);
              }}
            >
              {copied ? "Copied ✓" : "Copy"}
            </GhostBtn>
            {isOffice && (
              <GhostBtn ariaLabel="Replace the invite code with a new one" onClick={() => void regen()}>
                New code
              </GhostBtn>
            )}
          </div>
          <p className="mt-2 text-xs muted">
            Read this code to a teammate so they can join. Making a new code locks out anyone
            who only had the old one.
          </p>
        </Card>
        <ul className="list">
          {(state?.members ?? []).map((m) => (
            <li key={m.id}>
              <Card className="row-between" style={{ padding: "0.5rem 0.75rem" }}>
                <p className="text-sm" style={{ margin: 0 }}>
                  <strong>{m.name}</strong>{" "}
                  <span className="muted">
                    {m.isOwner ? "· Owner" : ""} {m.isYou ? "· This is you" : ""}
                  </span>
                </p>
                <div className="row-wrap" style={{ flexWrap: "nowrap" }}>
                  {isOffice && !m.isOwner ? (
                    <>
                      <label className="text-xs muted" htmlFor={`role-${m.id}`} style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>
                        Role for {m.name}
                      </label>
                      <select
                        id={`role-${m.id}`}
                        aria-label={`Role for ${m.name}`}
                        className="input"
                        style={{ width: "auto", minHeight: "2.25rem", padding: "0.25rem 0.5rem" }}
                        value={m.role}
                        onChange={(e) => void setRole(m.id, e.target.value as Role)}
                      >
                        <option value="field">Field</option>
                        <option value="office">Office</option>
                      </select>
                      {!m.isYou && (
                        <GhostBtn ariaLabel={`Remove ${m.name} from the business`} onClick={() => void remove(m.id)}>
                          Remove
                        </GhostBtn>
                      )}
                    </>
                  ) : (
                    <span className="text-sm muted">{m.role === "field" ? "Field" : "Office"}</span>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      </>)}


      {section === "advisor" && state.features.advisorAlerts && (<>
          {isOffice ? (
            <GuidedAdvisorSetup compact />
          ) : (
            <Card>
              <p className="text-sm" style={{ margin: 0 }}>
                Business type, service area and pricing setup are kept by the office.
              </p>
            </Card>
          )}
          <p className="section-title" style={{ fontSize: "1rem", marginTop: "0.75rem" }}>Advisor settings</p>
          <AdvisorPreferencesSection isOffice={isOffice} />
          <p className="section-title" style={{ fontSize: "1rem", marginTop: "1.25rem" }}>Advisor alerts</p>
          <p className="text-sm muted">Things the Advisor flagged for a human to answer. Answering one keeps you right here.</p>
          <AdvisorAlertsSection onOpenJob={(id) => router.push(`/jobs/${id}`)} />

      </>)}


      {section === "billing" && isOffice && (<>
          <BillingSection />

      </>)}


      {section === "data" && (<>
        <div id="sync" style={{ scrollMarginTop: "6rem" }}>
        <p className="section-title" style={{ fontSize: "1rem" }}>Sync — offline field captures</p>
        <Card>
          <p className="text-sm" style={{ margin: 0 }}>
            <strong>{pendingCount}</strong> capture{pendingCount === 1 ? "" : "s"} on this phone
            waiting to sync
            {sync.data
              ? ` · Server: ${sync.data.applied} applied, ${sync.data.failed} failed, ${sync.data.pending} pending`
              : ""}
            .
          </p>
          <p className="mt-1 text-xs muted">
            New customers and jobs, voice notes, photos, costs and status changes are saved on
            the phone first, then pushed when there&apos;s signal. Retries are safe — each capture
            carries its own ID, so nothing lands twice.
          </p>
          <div className="mt-2 row-wrap">
            <PrimaryBtn ariaLabel="Sync now" disabled={syncing} onClick={() => void syncNow().then(() => sync.reload())}>
              {syncing ? "Syncing…" : "Sync now"}
            </PrimaryBtn>
          </div>
          {lastSyncError && <p className="error text-sm">{lastSyncError}</p>}
          {sync.data && sync.data.recent.length > 0 && (
            <ul className="mt-3 list">
              {sync.data.recent.slice(0, 8).map((r) => (
                <li key={r.id} className="row-between text-sm">
                  <span className="muted">
                    {r.kind.replace("_", " ")} · {new Date(r.createdAt).toLocaleString()}
                  </span>
                  <span style={{ color: r.status === "failed" ? "var(--red)" : r.status === "applied" ? "var(--green)" : "var(--warn)" }}>
                    {r.status}
                    {r.error ? ` — ${r.error}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <SyncConflictsSection onOpenJob={(id) => router.push(`/jobs/${id}`)} />
        </div>
        <p className="section-title" style={{ fontSize: "1rem", marginTop: "1.25rem" }}>How things work</p>
        <ul className="list">
          {providerRows.map((p) => (
            <li key={p.label}>
              <Card>
                <p className="text-sm" style={{ margin: 0 }}>
                  <strong>{p.label}</strong>{" "}
                  <span className="tag">{p.value}</span>
                </p>
                <p className="mt-1 text-xs muted" style={{ margin: "0.25rem 0 0" }}>{p.note}</p>
              </Card>
            </li>
          ))}
        </ul>
      </>)}

      {section === "help" && (<>
        <HelpSection isOffice={isOffice} businessName={state?.businessName ?? ""} accountEmail={state?.accountEmail ?? ""} />
      </>)}

      {section === "data" && isOffice && (
        <Section title="Download my data">
          <Card>
            <p className="text-sm" style={{ margin: 0 }}>
              Download everything this business has in the app: customers, jobs with their
              quote/cost/profit, and the full money ledger — as spreadsheets you can open
              anywhere. The complete export is one file with every record (estimates,
              invoices, payments, price book, photo list with download links, and more).
            </p>
            <div className="mt-2 btn-stack">
              <PrimaryBtn ariaLabel="Download my business data as spreadsheets" disabled={exportBusy} onClick={() => void doExport()}>
                {exportBusy ? "Preparing…" : "Download spreadsheets"}
              </PrimaryBtn>
              <a className="btn-ghost" href="/api/export?kind=full" download>
                Complete export
              </a>
            </div>
            {exportNote && <p className="notice" role="status">{exportNote}</p>}
          </Card>
        </Section>
      )}

      {section === "account" && (
      <Section title="Sign out">
        <Card>
          <p className="text-sm" style={{ margin: 0 }}>
            Signed in as <strong>{state?.accountName}</strong>. Signing out only affects
            this phone — your business and jobs stay saved.
          </p>
          <div className="mt-2">
            <GhostBtn ariaLabel="Sign out" onClick={() => void signOut()}>
              Sign out
            </GhostBtn>
          </div>
        </Card>
      </Section>
      )}
    </div>
  );
}

// --- Help: plain short sections. Getting Started / Feature overviews
// / Using the Advisor / Support. Teaching text lives here, not on
// the Account card. ---
function HelpSection({ isOffice, businessName, accountEmail }: { isOffice: boolean; businessName: string; accountEmail: string }) {
  const blocks: { title: string; lines: string[] }[] = [
    {
      title: "Getting started",
      lines: [
        "Office or field? The office sets up the business, handles quotes, invoices, payments and the price book, and sees the money. Field accounts keep it simple on site — their jobs, photos, notes and costs — and never see money.",
        "Setting up: the owner creates the business (that account is office automatically), picks who uses the app and their trade, and gets an invite code. Teammates create their own account, choose \u201CI'm joining my crew\u201D, and enter the code — they start as field. The office can promote anyone in Setup \u2192 Team.",
        "Your first job: Jobs \u2192 New job, add the customer, then talk the estimate through (next section). Everyone signed into the business sees the same jobs on their own phone.",
      ],
    },
    {
      title: "Feature overviews",
      lines: [
        "Jobs: every job from lead to paid, with its estimate, photos, notes, costs, invoices and history in one place.",
        "Feature toggles (Setup \u2192 Features): turn parts of the app on or off to fit your business — team, approvals, scheduling, price book, Advisor alerts, texts, money view. Off hides it, nothing is deleted. The business-size picker sets sensible defaults; flip individual switches any time, then Save.",
        "Invite codes (Setup \u2192 Team): read the code to a teammate so they can join your business. Making a new code locks out anyone who only had the old one. Nobody outside your business can see your jobs.",
        "Offline: notes, photos, costs and status changes save on the phone first and sync when there's signal. Setup \u2192 Data & sync shows what's waiting.",
      ],
    },
    {
      title: "Using the Advisor",
      lines: [
        "Dictate an estimate: open the job, tap the mic in \u201CTalk it through\u201D, and walk the work out loud — what needs doing, sizes, materials, roughly how long, and any prices you know. Tap stop, check the words, then tap Draft estimate items. Drafts wait for the office to check and price; nothing reaches the customer until the office approves.",
        "Field notes: tap the mic, talk, tap stop — the note saves itself. When it syncs, draft line items are pulled out for the office to approve.",
        "Prices come first from what you said, your price book, or your past approved work. If none of those fit, the Advisor may suggest a price range, clearly marked \u201Csuggested — office check\u201D with its basis and confidence. The office approves or edits every line before a customer sees any price.",
        "Advisor warnings (Setup \u2192 Advisor): plain heads-ups like materials that might be missing, a better way to do the job, an estimate priced below your price book, low profit, or costs climbing toward the quote. Set how much it warns you — only the important stuff, balanced, or everything — and answer alerts right where they sit.",
      ],
    },
    {
      title: "Delete account",
      lines: [
        "Deleting is permanent. Business owners: this removes the whole business workspace and its records, plus your login. Team members: this removes your login and access; business records stay with the business. Export your data first if you need a copy.",
      ],
    },
    {
      title: "Support",
      lines: [
        "Something look wrong? Red text means something failed or needs fixing; green means it saved or worked. Amber means waiting or needs a look, not an error.",
        isOffice
          ? "Your data is yours: Setup \u2192 Data & sync \u2192 Download my data exports customers, jobs and the money ledger as spreadsheets any time."
          : "Questions about pay, prices or a job's money go to your office — field accounts don't show money on purpose.",
        "Still stuck? Use the support chat below — quick answers first, and Talk to a person if it can't help. Tell us what screen you were on and what you tapped; that makes the fix fast.",
      ],
    },
  ];
  return (
    <div>
      {blocks.map((b) => (
        <div key={b.title} style={{ marginTop: "0.75rem" }}>
          <p className="section-title" style={{ fontSize: "1rem" }}>{b.title}</p>
          <Card>
            {b.lines.map((line, i) => (
              <p key={i} className="text-sm" style={i === 0 ? { margin: 0 } : { margin: "0.5rem 0 0" }}>
                {line}
              </p>
            ))}
            {b.title === "Support" && (
              <SupportChat businessName={businessName} accountEmail={accountEmail} />
            )}
            {b.title === "Delete account" && <DeleteAccountBox />}
          </Card>
        </div>
      ))}
    </div>
  );
}

// --- Features: business-size preset + individual toggles. Disabled
// features are hidden, never deleted. Office edits; field sees the
// current setup read-only. ---

function FeaturesSection({
  features,
  businessSize,
  isOffice,
  onSaved,
  onError,
}: {
  features: WorkspaceFeatures;
  businessSize: BusinessSize | null;
  isOffice: boolean;
  onSaved: () => void;
  onError: (e: string | null) => void;
}) {
  // Local edits only — flipping switches never refreshes the screen.
  // Save applies everything at once (one reload after saving).
  const [local, setLocal] = useState<WorkspaceFeatures>(features);
  const [size, setSize] = useState<BusinessSize | null>(businessSize);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const dirty =
    size !== businessSize ||
    FEATURE_DEFS.some((def) => local[def.key] !== features[def.key]);

  // Follow server state only when there are no unsaved edits, so a
  // background reload never wipes changes in progress.
  useEffect(() => {
    if (!dirty) {
      setLocal(features);
      setSize(businessSize);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [features, businessSize]);

  const save = async () => {
    setBusy(true);
    setNote(null);
    onError(null);
    try {
      await updateFeatures({ features: local, businessSize: size });
      setNote("Saved — screens update right away. Turning a feature off hides it; nothing is deleted.");
      onSaved();
    } catch (e) {
      onError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const discard = () => {
    setLocal(features);
    setSize(businessSize);
    setNote(null);
  };

  return (
    <Card>
      <p className="text-sm" style={{ margin: 0 }}>
        Shape the app to your business. Pick a size to reset to that setup, or flip
        individual features — whatever the default missed. Nothing changes until you
        tap Save.
      </p>
      <div className="mt-3">
        <span className="label">Who uses the app?</span>
        {SIZE_OPTIONS.map((opt) => (
          <label
            key={opt.value}
            className="toggle-row"
            style={{ cursor: isOffice && !busy ? "pointer" : "default" }}
          >
            <input
              type="radio"
              name="feat-size"
              value={opt.value}
              disabled={!isOffice || busy}
              checked={size === opt.value}
              onChange={() => {
                setSize(opt.value);
                setLocal(presetForSize(opt.value));
                setNote(null);
              }}
            />
            <span>
              <strong className="text-sm">{opt.label}</strong>
              <span className="text-xs muted" style={{ display: "block" }}>{opt.description}</span>
            </span>
          </label>
        ))}
        <p className="mt-1 text-xs muted">
          Picking a size resets the switches below. Grow later? Switch anytime —
          nothing is lost, and it doesn&apos;t change the price.
        </p>
      </div>
      <div className="mt-2">
        {FEATURE_DEFS.map((def) => (
          <label
            key={def.key}
            className="toggle-row"
            style={{ cursor: isOffice ? "pointer" : "default" }}
          >
            <input
              type="checkbox"
              checked={local[def.key]}
              disabled={!isOffice || busy}
              onChange={(e) => {
                setLocal({ ...local, [def.key]: e.target.checked } as WorkspaceFeatures);
                setNote(null);
              }}
              aria-label={def.label}
            />
            <span>
              <strong className="text-sm">{def.label}</strong>
              <span className="text-xs muted" style={{ display: "block" }}>{def.description}</span>
            </span>
          </label>
        ))}
      </div>
      {!isOffice && (
        <p className="mt-2 text-xs muted">The office controls these settings.</p>
      )}
      {isOffice && (
        <div className="mt-3 row-wrap" style={{ alignItems: "center" }}>
          <PrimaryBtn
            ariaLabel="Save feature settings"
            disabled={busy || !dirty}
            onClick={() => void save()}
          >
            {busy ? "Saving…" : "Save features"}
          </PrimaryBtn>
          {dirty && !busy && (
            <>
              <span className="text-sm warn-text">
                Unsaved changes
              </span>
              <GhostBtn ariaLabel="Discard feature changes" onClick={discard}>
                Discard
              </GhostBtn>
            </>
          )}
        </div>
      )}
      {note && !dirty && <p className="notice" role="status">{note}</p>}
    </Card>
  );
}

// --- Sync conflicts: a queued field change clashed with the office
// version. Never fails silently — the office picks one side here. ---

function SyncConflictsSection({ onOpenJob }: { onOpenJob: (jobId: number) => void }) {
  const conflicts = useLoad(() => listSyncConflicts());
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [resolvedNote, setResolvedNote] = useState<string | null>(null);

  const resolve = async (c: SyncConflict, resolution: "kept_office" | "applied_field") => {
    setBusyId(c.id);
    setError(null);
    try {
      await resolveSyncConflict({ conflictId: c.id, resolution });
      setResolvedNote(
        resolution === "applied_field"
          ? "Field change applied — the job moved to the field's stage."
          : "Kept the office version — the field change was set aside.",
      );
      void conflicts.reload();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div id="sync-conflicts" style={{ scrollMarginTop: "6rem" }}>
      <h3 className="section-title" style={{ marginTop: "1rem" }}>Needs a look — sync conflicts</h3>
      {conflicts.loading ? (
        <p className="muted text-sm">Checking for conflicts…</p>
      ) : conflicts.error ? (
        <div>
          <p className="error text-sm">Conflicts didn&apos;t load.</p>
          <div className="mt-2">
            <GhostBtn onClick={() => void conflicts.reload()}>Try again</GhostBtn>
          </div>
        </div>
      ) : (conflicts.data?.conflicts.length ?? 0) === 0 ? (
        <p className="text-sm muted">No conflicts. When a field change clashes with the office version, it shows up here instead of failing quietly.</p>
      ) : (
        <ul className="list">
          {(conflicts.data?.conflicts ?? []).map((c) => {
            const field = c.fieldPayload as Record<string, unknown>;
            const server = c.serverValue as Record<string, unknown>;
            const fieldStatus = typeof field.status === "string" ? STATUS_LABEL[field.status as keyof typeof STATUS_LABEL] ?? field.status : "?";
            const serverStatus = typeof server.status === "string" ? STATUS_LABEL[server.status as keyof typeof STATUS_LABEL] ?? server.status : "?";
            return (
              <li key={c.id}>
                <Card className="alert-card">
                  <p className="text-sm" style={{ margin: 0 }}>
                    <strong>Job #{c.jobId}</strong> — a status change from the field clashed with
                    the office version.
                  </p>
                  <p className="mt-1 text-sm muted" style={{ margin: "0.25rem 0 0" }}>
                    Field wanted: <strong>{fieldStatus}</strong>
                    {typeof field.baseStatus === "string" ? ` (it was ${STATUS_LABEL[field.baseStatus as keyof typeof STATUS_LABEL] ?? field.baseStatus} when queued)` : ""}
                    <br />
                    Office version now: <strong>{serverStatus}</strong>
                    {server.archived ? " · archived" : ""}
                    <br />
                    <span className="text-xs">{new Date(c.createdAt).toLocaleString()}</span>
                  </p>
                  <div className="mt-2 row-wrap">
                    <PrimaryBtn ariaLabel="Apply the field change" disabled={busyId === c.id} onClick={() => void resolve(c, "applied_field")}>
                      Apply field change
                    </PrimaryBtn>
                    <GhostBtn ariaLabel="Keep the office version" disabled={busyId === c.id} onClick={() => void resolve(c, "kept_office")}>
                      Keep office version
                    </GhostBtn>
                    <GhostBtn ariaLabel="Open that job" onClick={() => onOpenJob(c.jobId)}>
                      Open job →
                    </GhostBtn>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      {resolvedNote && <p className="notice" role="status">{resolvedNote}</p>}
      <ErrBox error={error} />
    </div>
  );
}

// --- Billing: the business's own subscription (Stripe TEST mode only) ---

function BillingSection() {
  const billing = useLoad(() => getBillingStatus());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [trialJustStarted, setTrialJustStarted] = useState<string | null>(null);

  const go = async (
    fn: () => Promise<{ url: string | null; error?: string | null }>,
  ) => {
    setBusy(true);
    setError(null);
    try {
      const r = await fn();
      if (r.url) {
        window.location.href = r.url;
        return;
      }
      // Server returns plain copy (e.g. payments not open yet) — show it
      // as a notice, never a generic error.
      setError(r.error ?? "Checkout didn't open — please try again in a minute.");
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  if (billing.loading) return <p className="muted text-sm">Loading subscription & billing…</p>;
  if (billing.error || !billing.data) {
    return (
      <Card>
        <p className="error text-sm">
          Subscription &amp; Billing didn&apos;t load — the subscription service may not be set up yet.
        </p>
        <div className="mt-2">
          <GhostBtn onClick={() => void billing.reload()}>Try again</GhostBtn>
        </div>
      </Card>
    );
  }
  const b = billing.data;
  const startTrial = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await startFreeTrial();
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setTrialJustStarted(r.trialEndsAt);
      void billing.reload();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <p className="text-sm" style={{ margin: 0 }}>
        {b.hasSubscription ? (
          <>Subscription: <strong>{b.status ?? "active"}</strong>
          {b.currentPeriodEnd ? ` · current period ends ${b.currentPeriodEnd.slice(0, 10)}` : ""}</>
        ) : b.inTrial ? (
          <>Free trial: <strong>{b.trialDaysLeft} days left</strong>
          {b.trialEndsAt ? ` · ends ${b.trialEndsAt.slice(0, 10)}` : ""} · full plan, no job limit</>
        ) : b.trialStartedAt ? (
          <>Free trial ended{b.trialEndsAt ? ` ${b.trialEndsAt.slice(0, 10)}` : ""} · free plan (4 jobs a month)</>
        ) : (
          <>Free plan (4 jobs a month)</>
        )}
      </p>
      {b.hasSubscription && b.status === "past_due" && (
        <p className="mt-1 text-xs" role="alert">
          Your last subscription payment didn&apos;t go through. Tap Manage subscription &amp; billing below and update your card
          {b.paidThrough
            ? ` — your full-plan access runs until ${b.paidThrough.slice(0, 10)}, then your account returns to the free plan (4 jobs a month) until the payment goes through.`
            : " to keep the full plan; otherwise your account returns to the free plan (4 jobs a month)."}
          {" "}Your jobs and records stay saved and exportable either way.
        </p>
      )}
      {b.hasSubscription && b.cancelAtPeriodEnd && b.status !== "past_due" && (
        <p className="mt-1 text-xs" role="status">
          Your subscription is cancelled
          {b.currentPeriodEnd
            ? ` — you keep full-plan access until ${b.currentPeriodEnd.slice(0, 10)}, and you won't be charged again.`
            : " — you keep full-plan access until the period you paid for ends, and you won't be charged again."}
          {" "}Changed your mind? Tap Manage subscription &amp; billing to undo the cancellation
          before that date. After it, you&apos;re on the free plan (4 jobs a
          month) and your records stay saved and exportable.
        </p>
      )}
      {!b.hasSubscription && b.trialStartedAt && !b.inTrial && (
        <p className="mt-1 text-xs" role="status">
          Your free two months are over, so the full plan has switched off and
          you&apos;re on the free plan (4 jobs a month). All your jobs and records are
          still here and exportable — nothing was deleted. Subscribe below to turn the
          full plan back on.
        </p>
      )}
      {b.inTrial && !b.hasSubscription && (
        <p className="mt-1 text-xs" role="status">
          Subscribe now and your remaining free trial still runs first — your card is
          saved today, and the first charge happens after your trial ends
          {b.trialEndsAt ? ` on ${b.trialEndsAt.slice(0, 10)}` : ""}. Or stay on the
          free plan (4 jobs a month) when the trial ends.
        </p>
      )}
      <p className="mt-1 text-xs muted">
        First two months free, no card required to start. After that the paid plan is
        $49.99 a month month-to-month, or $499 billed annually, and
        lifts the job limit — or stay on the free plan. We only ask for a card when you
        choose to pay, and billing is automatic from then on. Cancelling ends access at
        the period end; your data stays readable and exportable.
      </p>
      {/* Trial not started: both options, equal weight (Rob approved,
          Dec 26, 2026) — never just a gold start button. Staying on
          the free plan is shown as the current state, not a lesser
          choice hidden under the trial. */}
      {!b.hasSubscription && !b.trialStartedAt && (
        <>
          <p className="mt-3 text-sm" style={{ fontWeight: 700, marginBottom: 0 }}>
            How do you want to start?
          </p>
          <TrialChoiceCards
            busy={busy}
            current="free"
            onPick={(choice) => {
              if (choice === "trial") void startTrial();
            }}
          />
        </>
      )}
      {trialJustStarted && (
        <p className="notice" role="status">
          {trialChoiceConfirmation("trial", trialJustStarted)}
        </p>
      )}
      <ErrBox error={error} />
      {/* Plan choices always show (Rob, Jan 1, 2027): a subscription
          page has Subscribe buttons even while online payment setup
          is finishing. Tapping one then shows the plain honest
          message from the server in-page — no dead page, no fake
          success, trial unaffected. */}
      {!b.hasSubscription ? (
        <>
          <p className="mt-3 text-sm" style={{ fontWeight: 700, marginBottom: 0 }}>
            Choose your plan
          </p>
          <p className="mt-1 text-xs muted">
            Free plan: 4 jobs a month. Paid plan: unlimited jobs and
            unlimited field seats — same price however big the crew gets.
          </p>
          <div className="mt-2 row-wrap">
            <PrimaryBtn ariaLabel="Subscribe monthly, $49.99 a month" disabled={busy} onClick={() => void go(() => startSubscriptionCheckout({ plan: "monthly" }))}>
              {busy ? "Opening…" : "Subscribe monthly — $49.99/mo"}
            </PrimaryBtn>
            <PrimaryBtn ariaLabel="Subscribe annual, $499 a year" disabled={busy} onClick={() => void go(() => startSubscriptionCheckout({ plan: "annual" }))}>
              {busy ? "Opening…" : "Subscribe annual — $499/yr"}
            </PrimaryBtn>
          </div>
          <p className="mt-1 text-xs muted">
            {b.inTrial
              ? "Your card is saved today and the first charge happens after your free trial ends. Cancel anytime — access runs to the end of the period you paid for, and your data stays readable and exportable."
              : "Cancel anytime — access runs to the end of the period you paid for, and your data stays readable and exportable."}
          </p>
          {!b.paymentsOpen && (
            <p className="mt-2 text-sm" role="status">
              Online payment setup is finishing
              {b.inTrial && b.trialEndsAt
                ? ` — your free trial runs until ${b.trialEndsAt.slice(0, 10)}, no card needed yet.`
                : " — no card is needed yet."}{" "}
              We&apos;ll email you when subscribing opens.
            </p>
          )}
        </>
      ) : (
        <div className="mt-2 row-wrap">
          <PrimaryBtn ariaLabel="Manage subscription and billing" disabled={busy} onClick={() => void go(() => openBillingPortal())}>
            {busy ? "Opening…" : "Manage subscription & billing"}
          </PrimaryBtn>
        </div>
      )}

    </Card>
  );
}


function DeleteAccountBox() {
  const [confirm, setConfirm] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div style={{ marginTop: "0.75rem" }}>
      <input
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
        placeholder="Type DELETE to confirm"
        aria-label="Type DELETE to confirm account deletion"
        style={{ width: "100%", padding: "0.6rem", borderRadius: 8, border: "1px solid var(--border, #ccc)" }}
      />
      {err && <ErrBox error={err} />}
      <div style={{ marginTop: "0.5rem" }}>
        <GhostBtn
          disabled={busy || confirm !== "DELETE"}
          onClick={async () => {
            setBusy(true); setErr(null);
            try {
              await deleteAccount({ confirm: "DELETE" });
              window.location.href = "/sign-in";
            } catch (e) { setErr(errText(e)); setBusy(false); }
          }}
        >
          {busy ? "Deleting…" : "Delete my account permanently"}
        </GhostBtn>
      </div>
    </div>
  );
}

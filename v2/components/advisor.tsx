// Advisor — the one-screen questionnaire shown after business creation,
// the preferences section in Setup, and the alerts list. No popups
// anywhere; alerts are answered inline (Review / Already accounted for /
// Dismiss) and also surface in the Money tab's follow-ups feed.
//
// The feature is "Advisor" everywhere users can see it — never "AI".
"use client";

import { useState } from "react";
import {
  getAdvisorPreferences,
  listAdvisorAlerts,
  saveAdvisorAccountPreferences,
  saveAdvisorBusinessPreferences,
  saveAdvisorQuestionnaire,
} from "@/lib/actions/advisor";
import { useLoad } from "@/components/outbox-context";
import { AnswerAlertButtons } from "@/components/money";
import { Card, ErrBox, GhostBtn, PrimaryBtn } from "@/components/ui";
import { errText } from "@/lib/helpers";
import type { AdvisorPrefs } from "@/lib/types";

export const CHECK_DESCRIPTIONS: {
  key: "forgotten_expenses" | "missing_material_labour" | "unpaid_invoices" | "cost_overrun" | "low_margin";
  label: string;
  detail: string;
}[] = [
  {
    key: "forgotten_expenses",
    label: "Forgotten expenses",
    detail: "An issued estimate has material + labour but no other line — no disposal, dump, travel or delivery. Did something get left off?",
  },
  {
    key: "missing_material_labour",
    label: "Estimates with no materials or no labour",
    detail: "An issued estimate is missing one side of the job entirely — all labour and no materials, or the other way round.",
  },
  {
    key: "unpaid_invoices",
    label: "Invoices that haven't been paid",
    detail: "An invoice is past its due date with money still owed. Worth chasing today?",
  },
  {
    key: "cost_overrun",
    label: "Jobs whose costs are running over the quote",
    detail: "The costs logged on a job have reached the quote — the job may be losing money.",
  },
  {
    key: "low_margin",
    label: "Estimates priced below your level",
    detail: "The margin implied by an estimate falls below the floor you set, once costs are logged.",
  },
];

type CheckKey = (typeof CHECK_DESCRIPTIONS)[number]["key"];

export const DEFAULT_CHECKS: Record<CheckKey, boolean> = {
  forgotten_expenses: true,
  missing_material_labour: true,
  unpaid_invoices: true,
  cost_overrun: true,
  low_margin: true,
};

const ALERT_LABELS: Record<string, string> = {
  forgotten_expenses: "Forgotten expenses",
  missing_material_labour: "Estimates with no materials or no labour",
  unpaid_invoices: "Invoices that haven't been paid",
  cost_overrun: "Jobs whose costs are running over the quote",
  low_margin: "Estimates priced below your level",
  drafts_waiting: "Drafts waiting",
  estimate_feedback: "Estimate feedback",
};

// --- One-screen questionnaire (after business creation, creator only) ---

export function AdvisorQuestionnaire({ onDone }: { onDone: () => void }) {
  const [checks, setChecks] = useState<Record<CheckKey, boolean>>({ ...DEFAULT_CHECKS });
  const [surfacing, setSurfacing] = useState<"important_only" | "important_and_savers" | "everything">("important_only");
  const [proactiveness, setProactiveness] = useState<"conservative" | "balanced" | "detailed">("balanced");
  const [marginFloor, setMarginFloor] = useState("20");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (useDefaults: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await saveAdvisorQuestionnaire({
        checks: useDefaults ? { ...DEFAULT_CHECKS } : checks,
        surfacing: useDefaults ? "important_only" : surfacing,
        proactiveness: useDefaults ? "balanced" : proactiveness,
        margin_floor_percent: useDefaults ? 20 : Math.max(0, Math.min(100, Number(marginFloor) || 20)),
      });
      onDone();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <h2 className="section-title" style={{ fontSize: "1.25rem" }}>A second set of eyes on the numbers</h2>
      <p className="mt-1 text-sm muted">
        Your Advisor watches the figures already in the app — estimates, costs, invoices — and
        asks when something looks off. It never invents numbers and never changes anything on
        its own; every flag waits for a human to answer it. Pick what it should watch for.
      </p>
      <div className="mt-3">
        {CHECK_DESCRIPTIONS.map((c) => (
          <label key={c.key} className="toggle-row" style={{ cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={checks[c.key]}
              onChange={(e) => setChecks((prev) => ({ ...prev, [c.key]: e.target.checked }))}
            />
            <span>
              <span className="text-sm" style={{ fontWeight: 600 }}>{c.label}</span>
              <span className="text-xs muted" style={{ display: "block" }}>{c.detail}</span>
            </span>
          </label>
        ))}
      </div>
      <div className="mt-3 form-stack">
        <div>
          <label className="label" htmlFor="adv-surfacing">How much should it show you?</label>
          <select id="adv-surfacing" className="input" value={surfacing} onChange={(e) => setSurfacing(e.target.value as typeof surfacing)}>
            <option value="important_only">Important things only</option>
            <option value="important_and_savers">Important things + money-savers</option>
            <option value="everything">Everything it notices</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="adv-proactiveness">How often should it speak up?</label>
          <select id="adv-proactiveness" className="input" value={proactiveness} onChange={(e) => setProactiveness(e.target.value as typeof proactiveness)}>
            <option value="conservative">Only when it matters most</option>
            <option value="balanced">A balanced amount</option>
            <option value="detailed">Often, with more detail</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="adv-margin">Low-margin floor (%)</label>
          <input
            id="adv-margin"
            className="input"
            inputMode="numeric"
            value={marginFloor}
            onChange={(e) => setMarginFloor(e.target.value)}
            placeholder="20"
          />
          <p className="text-xs muted">An estimate whose margin falls below this gets flagged — only once costs are logged.</p>
        </div>
      </div>
      <ErrBox error={error} />
      <div className="mt-3 row-wrap">
        <PrimaryBtn ariaLabel="Save Advisor settings" disabled={busy} onClick={() => void save(false)}>
          {busy ? "Saving…" : "Use these settings"}
        </PrimaryBtn>
        <GhostBtn onClick={() => void save(true)}>Skip — use defaults</GhostBtn>
      </div>
    </Card>
  );
}

// --- Preferences section (Setup) ---

export function AdvisorPreferencesSection({ isOffice }: { isOffice: boolean }) {
  const prefs = useLoad(() => getAdvisorPreferences());
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<AdvisorPrefs["business"] | null>(null);
  const [surfacing, setSurfacing] = useState<AdvisorPrefs["account"]["surfacing"] | null>(null);

  const business: AdvisorPrefs["business"] | undefined = draft ?? prefs.data?.business;
  const accountSurfacing = surfacing ?? prefs.data?.account.surfacing;

  const saveBusiness = async () => {
    if (!business) return;
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      await saveAdvisorBusinessPreferences(business);
      setDraft(null);
      setSaved("Advisor settings saved.");
      void prefs.reload();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const saveAccount = async () => {
    if (!accountSurfacing) return;
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      await saveAdvisorAccountPreferences({ surfacing: accountSurfacing });
      setSurfacing(null);
      setSaved("Your Advisor view saved.");
      void prefs.reload();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  if (prefs.loading) return <p className="muted text-sm">Loading Advisor settings…</p>;
  if (prefs.error || !prefs.data || !business) {
    return (
      <Card>
        <p className="error text-sm">Advisor settings didn&apos;t load.</p>
        <div className="mt-2">
          <GhostBtn onClick={() => void prefs.reload()}>Try again</GhostBtn>
        </div>
      </Card>
    );
  }

  const patchBusiness = (patch: Partial<AdvisorPrefs["business"]>) =>
    setDraft({ ...business, ...patch });

  return (
    <div>
      <Card>
        <p className="text-sm" style={{ margin: 0 }}>
          The Advisor watches the figures already in the app and asks when something looks off.
          It never invents numbers and never changes anything on its own.
        </p>
        <div className="mt-2 row-wrap">
          <label className="toggle-row" style={{ cursor: isOffice ? "pointer" : "default", padding: 0 }}>
            <input
              type="checkbox"
              checked={business.advisor_enabled}
              disabled={!isOffice}
              onChange={(e) => patchBusiness({ advisor_enabled: e.target.checked })}
            />
            <span className="text-sm" style={{ fontWeight: 600 }}>
              Advisor on — {business.advisor_enabled ? "watching for the checks below" : "off: no checks run and no alerts show anywhere"}
            </span>
          </label>
        </div>
        {!isOffice && (
          <p className="text-xs muted">Business-wide Advisor settings are kept by the office.</p>
        )}
      </Card>

      <Card>
        <p className="section-title" style={{ fontSize: "1rem" }}>What the Advisor watches for</p>
        {CHECK_DESCRIPTIONS.map((c) => (
          <label key={c.key} className="toggle-row" style={{ cursor: isOffice ? "pointer" : "default" }}>
            <input
              type="checkbox"
              checked={business[`check_${c.key}`]}
              disabled={!isOffice}
              onChange={(e) => patchBusiness({ [`check_${c.key}`]: e.target.checked } as Partial<AdvisorPrefs["business"]>)}
            />
            <span>
              <span className="text-sm" style={{ fontWeight: 600 }}>{c.label}</span>
              <span className="text-xs muted" style={{ display: "block" }}>{c.detail}</span>
            </span>
          </label>
        ))}
        <div className="mt-3 grid-2">
          <div>
            <label className="label" htmlFor="adv-margin-floor">Low-margin floor (%)</label>
            <input
              id="adv-margin-floor"
              className="input"
              inputMode="numeric"
              disabled={!isOffice}
              value={String(business.margin_floor_percent)}
              onChange={(e) => patchBusiness({ margin_floor_percent: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })}
            />
          </div>
          <div>
            <label className="label" htmlFor="adv-overrun">Cost overrun threshold (%)</label>
            <input
              id="adv-overrun"
              className="input"
              inputMode="numeric"
              disabled={!isOffice}
              value={String(business.overrun_threshold_percent)}
              onChange={(e) => patchBusiness({ overrun_threshold_percent: Math.max(1, Math.min(1000, Number(e.target.value) || 100)) })}
            />
            <p className="text-xs muted">Flag a job when its costs reach this % of the approved quote.</p>
          </div>
        </div>
        <div className="mt-3">
          <label className="label" htmlFor="adv-proactiveness-setup">How often it speaks up</label>
          <select
            id="adv-proactiveness-setup"
            className="input"
            disabled={!isOffice}
            value={business.proactiveness}
            onChange={(e) => patchBusiness({ proactiveness: e.target.value as AdvisorPrefs["business"]["proactiveness"] })}
          >
            <option value="conservative">Only when it matters most</option>
            <option value="balanced">A balanced amount</option>
            <option value="detailed">Often, with more detail</option>
          </select>
        </div>
        {isOffice && (
          <div className="mt-3">
            <PrimaryBtn ariaLabel="Save Advisor business settings" disabled={busy || !draft} onClick={() => void saveBusiness()}>
              {busy ? "Saving…" : "Save Advisor settings"}
            </PrimaryBtn>
          </div>
        )}
      </Card>

      <Card>
        <p className="section-title" style={{ fontSize: "1rem" }}>What you see</p>
        <p className="text-xs muted">
          Your own view — this changes what shows up for you, never whether an alert exists.
        </p>
        <label className="label" htmlFor="adv-surfacing-setup">Show me</label>
        <select
          id="adv-surfacing-setup"
          className="input"
          value={accountSurfacing}
          onChange={(e) => setSurfacing(e.target.value as AdvisorPrefs["account"]["surfacing"])}
        >
          <option value="important_only">Important things only</option>
          <option value="important_and_savers">Important things + money-savers</option>
          <option value="everything">Everything it notices</option>
        </select>
        <div className="mt-3">
          <PrimaryBtn ariaLabel="Save my Advisor view" disabled={busy || surfacing == null} onClick={() => void saveAccount()}>
            {busy ? "Saving…" : "Save my view"}
          </PrimaryBtn>
        </div>
      </Card>

      <ErrBox error={error} />
      {saved && <p className="notice">{saved}</p>}
    </div>
  );
}

// --- Alerts list (Setup) ---

export function AdvisorAlertsSection({ onOpenJob }: { onOpenJob: (jobId: number) => void }) {
  const alerts = useLoad(() => listAdvisorAlerts());
  const [filter, setFilter] = useState<"open" | "answered">("open");

  if (alerts.loading) return <p className="muted text-sm">Loading alerts…</p>;
  if (alerts.error || !alerts.data) {
    return (
      <Card>
        <p className="error text-sm">Advisor alerts didn&apos;t load.</p>
        <div className="mt-2">
          <GhostBtn onClick={() => void alerts.reload()}>Try again</GhostBtn>
        </div>
      </Card>
    );
  }

  const list = alerts.data.alerts.filter((a) => (filter === "open" ? a.state === "open" : a.state !== "open"));
  return (
    <div>
      {!alerts.data.advisorEnabled && (
        <p className="text-sm muted">
          The Advisor is off — no checks are running. Turn it back on in Advisor settings above.
        </p>
      )}
      <div className="filter-row">
        <button type="button" className="filter-btn" aria-pressed={filter === "open"} onClick={() => setFilter("open")}>
          Open
        </button>
        <button type="button" className="filter-btn" aria-pressed={filter === "answered"} onClick={() => setFilter("answered")}>
          Answered
        </button>
      </div>
      {list.length === 0 ? (
        <p className="mt-2 text-sm muted">
          {filter === "open"
            ? "No open alerts. When the numbers look off, the Advisor asks here — and in the Money tab's follow-ups."
            : "No answered alerts yet."}
        </p>
      ) : (
        <ul className="list">
          {list.map((a) => (
            <li key={a.id}>
              <Card className={`alert-card ${a.severity === "high" ? "high" : "medium"}`}>
                <p className="text-sm" style={{ margin: 0 }}>
                  <strong className="accent-text">Advisor: </strong>
                  {a.message}
                </p>
                <p className="mt-1 text-xs muted" style={{ margin: "0.125rem 0 0" }}>
                  {ALERT_LABELS[a.checkType] ?? "Advisor check"} ·{" "}
                  {a.severity} · {new Date(a.createdAt).toLocaleString()} · {a.state}
                </p>
                {a.state === "open" && (
                  <AnswerAlertButtons
                    alertId={a.id}
                    checkType={a.checkType}
                    jobId={a.jobId}
                    onAnswered={() => void alerts.reload()}
                  />
                )}
                {a.jobId != null && (
                  <div className="mt-2">
                    <GhostBtn ariaLabel="Open that job" onClick={() => onOpenJob(a.jobId as number)}>
                      Open job →
                    </GhostBtn>
                  </div>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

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
import { GuidedAdvisorSetup } from "@/components/guided-advisor-setup";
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
  underpriced: "Priced below your price book",
};

// --- One-screen questionnaire (after business creation, creator only) ---

export function AdvisorQuestionnaire({ onDone }: { onDone: () => void }) {
  const [guidedDone, setGuidedDone] = useState(false);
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

  const SHORT_HINTS: Record<CheckKey, string> = {
    forgotten_expenses: "No disposal, travel or delivery line",
    missing_material_labour: "All labour or all materials",
    unpaid_invoices: "Past due, money still owed",
    cost_overrun: "Costs reaching the quote",
    low_margin: "Priced under your profit floor",
  };

  if (!guidedDone) {
    return (
      <div>
        <GuidedAdvisorSetup onDone={() => setGuidedDone(true)} />
        <div className="mt-2 center">
          <button
            type="button"
            className="link-btn"
            aria-label="Skip guided setup for now"
            onClick={() => setGuidedDone(true)}
            style={{ minHeight: "48px" }}
          >
            Skip for now — set it up later in Setup → Advisor
          </button>
        </div>
      </div>
    );
  }

  return (
    <Card>
      <h2 className="center" style={{ fontSize: "1.3rem", margin: 0, lineHeight: 1.3, fontWeight: 700 }}>
        A second set of eyes on the numbers
      </h2>
      <p className="mt-1 center text-sm muted">
        Your Advisor flags numbers that look off. It never changes anything on its own.
      </p>
      <p className="mt-3 text-sm" style={{ fontWeight: 700, marginBottom: 0 }}>Watch for:</p>
      <div>
        {CHECK_DESCRIPTIONS.map((c) => (
          <label key={c.key} className="toggle-row" style={{ cursor: "pointer", alignItems: "center", minHeight: "52px", padding: "0.35rem 0" }}>
            <input
              type="checkbox"
              checked={checks[c.key]}
              onChange={(e) => setChecks((prev) => ({ ...prev, [c.key]: e.target.checked }))}
              style={{ width: "1.35rem", height: "1.35rem", flexShrink: 0 }}
            />
            <span>
              <span className="text-sm" style={{ fontWeight: 600 }}>{c.label}</span>
              <span className="text-xs muted" style={{ display: "block" }}>{SHORT_HINTS[c.key]}</span>
            </span>
          </label>
        ))}
      </div>
      <div className="mt-3 form-stack">
        <div>
          <label className="label" htmlFor="adv-surfacing">Show me</label>
          <select id="adv-surfacing" className="input" value={surfacing} onChange={(e) => setSurfacing(e.target.value as typeof surfacing)}>
            <option value="important_only">Important things only</option>
            <option value="important_and_savers">Important things + money-savers</option>
            <option value="everything">Everything it notices</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="adv-proactiveness">Advisor warnings</label>
          <select id="adv-proactiveness" className="input" value={proactiveness} onChange={(e) => setProactiveness(e.target.value as typeof proactiveness)}>
            <option value="conservative">Only the important stuff</option>
            <option value="balanced">Balanced</option>
            <option value="detailed">Tell me everything</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="adv-margin">Warn me if profit drops below (%)</label>
          <input
            id="adv-margin"
            className="input"
            inputMode="numeric"
            value={marginFloor}
            onChange={(e) => setMarginFloor(e.target.value)}
            placeholder="20"
          />
          <p className="text-xs muted" style={{ marginTop: "0.25rem" }}>Example: $1,000 estimate, $850 costs = 15% profit.</p>
        </div>
      </div>
      <ErrBox error={error} />
      <div className="mt-3" style={{ display: "grid", gap: "0.65rem" }}>
        <button
          type="button"
          aria-label="Save Advisor settings"
          disabled={busy}
          onClick={() => void save(false)}
          style={{ background: "linear-gradient(180deg, #e0ba45, #b8921f)", border: "1px solid var(--accent-deep)", borderRadius: "999px", padding: "0.95rem 1.4rem", minHeight: "56px", color: "#1a1405", fontSize: "1.05rem", fontWeight: 700, cursor: "pointer", width: "100%" }}
        >
          {busy ? "Saving…" : "Use these settings"}
        </button>
        <button
          type="button"
          aria-label="Skip — use defaults"
          disabled={busy}
          onClick={() => void save(true)}
          style={{ background: "transparent", border: "2px solid var(--accent)", borderRadius: "999px", padding: "0.95rem 1.4rem", minHeight: "56px", color: "var(--text)", fontSize: "1.05rem", fontWeight: 700, cursor: "pointer", width: "100%" }}
        >
          Skip — use defaults
        </button>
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
          Suggested prices are flagged ranges for office check. It never changes anything on its own.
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
            <label className="label" htmlFor="adv-margin-floor">Warn me if profit drops below (%)</label>
            <input
              id="adv-margin-floor"
              className="input"
              inputMode="numeric"
              disabled={!isOffice}
              value={String(business.margin_floor_percent)}
              onChange={(e) => patchBusiness({ margin_floor_percent: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })}
            />
            <p className="text-xs muted">Margin = what&apos;s left after costs. Example: $1,000 estimate, $850 costs = 15% margin. At 20, anything under 20% gets flagged as priced too thin.</p>
          </div>
          <div>
            <label className="label" htmlFor="adv-overrun">Warn me when costs reach this % of the quote</label>
            <input
              id="adv-overrun"
              className="input"
              inputMode="numeric"
              disabled={!isOffice}
              value={String(business.overrun_threshold_percent)}
              onChange={(e) => patchBusiness({ overrun_threshold_percent: Math.max(1, Math.min(1000, Number(e.target.value) || 100)) })}
            />
            <p className="text-xs muted">Example: quote is $1,000 and this is set to 100 — you get flagged when logged costs hit $1,000, meaning the job is eating the whole quote. Set it to 80 to get warned earlier, at $800.</p>
          </div>
        </div>
        <div className="mt-3">
          <label className="label" htmlFor="adv-proactiveness-setup">Advisor warnings</label>
          <select
            id="adv-proactiveness-setup"
            className="input"
            disabled={!isOffice}
            value={business.proactiveness}
            onChange={(e) => patchBusiness({ proactiveness: e.target.value as AdvisorPrefs["business"]["proactiveness"] })}
          >
            <option value="conservative">Only the important stuff</option>
            <option value="balanced">Balanced</option>
            <option value="detailed">Tell me everything</option>
          </select>
          <p className="text-xs muted">How much the Advisor warns you. &quot;Only the important stuff&quot; = rare, serious warnings only. &quot;Tell me everything&quot; = it also mentions smaller things it notices.</p>
        </div>
        <div className="mt-3">
          <label className="label" htmlFor="adv-pricing-source">Where draft prices come from</label>
          <select
            id="adv-pricing-source"
            className="input"
            disabled={!isOffice}
            value={business.pricing_source ?? "book"}
            onChange={(e) => patchBusiness({ pricing_source: e.target.value as AdvisorPrefs["business"]["pricing_source"] })}
          >
            <option value="book">My price book</option>
            <option value="none">No automatic pricing — office prices everything</option>
          </select>
          <p className="text-xs muted">When a field note doesn&apos;t state a price, the Advisor can fill it from your price book and mark the line as price-book priced for office approval. A price stated in the note always wins. Lines with no book or history match may carry a flagged suggested range for your service area — estimates, not live supplier prices — for office approval.</p>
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
        <p className="text-xs muted">What lands in your alerts list. &quot;Important only&quot; hides the small stuff. &quot;Money-savers&quot; adds flags that could save or make you money, like an estimate priced under your price book.</p>
        <div className="mt-3">
          <PrimaryBtn ariaLabel="Save my Advisor view" disabled={busy || surfacing == null} onClick={() => void saveAccount()}>
            {busy ? "Saving…" : "Save my view"}
          </PrimaryBtn>
        </div>
      </Card>

      <ErrBox error={error} />
      {saved && <p className="notice" role="status">{saved}</p>}
    </div>
  );
}


const SUGGESTION_SECTIONS: { key: string; heading: string; categories: string[] }[] = [
  { key: "missing", heading: "Might be missing", categories: ["missing_materials", "missing_labour", "overlooked_work", "forgotten_expenses"] },
  { key: "efficiency", heading: "Better way to do it", categories: ["efficiency", "practical_assistance"] },
  { key: "pricing", heading: "Pricing check", categories: ["underpriced"] },
];

type AlertSuggestion = { category?: string; suggestion?: string; reason?: string };

function AdvisorSuggestionSections({ figures }: { figures: Record<string, unknown> }) {
  const raw = figures?.suggestions;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const suggestions = raw as AlertSuggestion[];
  return (
    <div className="mt-2">
      {typeof figures.summary === "string" && figures.summary && (
        <p className="text-sm" style={{ margin: "0 0 0.5rem" }}>{figures.summary}</p>
      )}
      {SUGGESTION_SECTIONS.map((section) => {
        const items = suggestions.filter((x) => section.categories.includes(x.category ?? ""));
        if (items.length === 0) return null;
        return (
          <div key={section.key} className="mt-2">
            <p className="text-xs" style={{ margin: 0, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--accent)" }}>
              {section.heading}
            </p>
            <ul className="list" style={{ marginTop: "0.25rem" }}>
              {items.map((item, i) => (
                <li key={i} className="text-sm">
                  {item.suggestion}
                  {item.reason ? <span className="muted"> — {item.reason}</span> : null}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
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
          The Advisor is off — no checks are running. Turn it back on in Advisor settings in this section.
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
                {a.checkType === "estimate_feedback" && Array.isArray((a.figures as Record<string, unknown>)?.suggestions) ? (
                  <>
                    <p className="text-sm" style={{ margin: 0 }}>
                      <strong className="accent-text">Advisor estimate review</strong>
                    </p>
                    <AdvisorSuggestionSections figures={a.figures as Record<string, unknown>} />
                  </>
                ) : (
                  <p className="text-sm" style={{ margin: 0 }}>
                    <strong className="accent-text">Advisor: </strong>
                    {a.message}
                  </p>
                )}
                <p className="mt-1 text-xs muted" style={{ margin: "0.125rem 0 0" }}>
                  {ALERT_LABELS[a.checkType] ?? "Advisor check"} ·{" "}
                  {a.severity} · {new Date(a.createdAt).toLocaleString()} · {a.state}
                </p>
                {a.state === "open" && (
                  <AnswerAlertButtons
                    alertId={a.id}
                    checkType={a.checkType}
                    jobId={a.jobId}
                    onAnswered={() => undefined}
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

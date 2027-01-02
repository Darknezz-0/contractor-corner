// Money tab — ported from the v2 client (App.tsx MoneyView): money
// board, follow-ups feed (now merged with Advisor alerts and sync
// conflicts), unpaid invoices, jobs by stage, money ledger.
//
// Advisor follow-ups (kind starts with "advisor_" and carries an
// alertId) are answered inline — Review / Already accounted for /
// Dismiss — with no popup. Dismissing a category three times in a row
// offers, once, to turn that check off.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { getDashboard } from "@/lib/actions/dashboard";
import { answerAdvisorAlert } from "@/lib/actions/advisor";
import { useLoad } from "@/components/outbox-context";
import { Card, GhostBtn, Section } from "@/components/ui";
import { MoneyBoard } from "@/components/jobs";
import { FollowupsCard, VoiceInvoiceCard } from "@/components/outgoing-cards";
import { errText, money, STATUS_DOT, STATUS_LABEL } from "@/lib/helpers";
import type { Dashboard, JobStatus } from "@/lib/types";
import { HeadingIcon } from "@/components/heading-icon";

const CHECK_LABEL: Record<string, string> = {
  unpaid_invoices: "Unpaid invoices",
  cost_overrun: "Cost overruns",
  forgotten_expenses: "Forgotten expenses",
  missing_material_labour: "Estimates missing materials or labour",
  low_margin: "Low margins",
  drafts_waiting: "Drafts waiting",
  estimate_feedback: "Estimate feedback",
};

export function AnswerAlertButtons({
  alertId,
  checkType,
  jobId,
  onAnswered,
}: {
  alertId: number;
  checkType: string;
  jobId: number | null;
  onAnswered: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [suggestOff, setSuggestOff] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const answer = async (state: "reviewed" | "accounted_for" | "dismissed") => {
    setBusy(true);
    setError(null);
    try {
      const r = await answerAdvisorAlert({ alertId, state });
      if (r.suggestDisableCheck) setSuggestOff(true);
      setDone(
        state === "reviewed"
          ? "Marked as reviewed."
          : state === "accounted_for"
            ? "Marked as already accounted for — it won't come up again for this one."
            : "Dismissed.",
      );
      onAnswered();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="mt-2">
        <p className="text-sm ok-text" role="status" style={{ margin: 0 }}>{done}</p>
        {suggestOff && (
          <p className="mt-1 text-xs muted" style={{ margin: "0.25rem 0 0" }}>
            You&apos;ve dismissed {CHECK_LABEL[checkType] ?? "this kind of check"} three times in a
            row. If you don&apos;t want these, turn that check off in Setup → Advisor settings.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="mt-2">
      <div className="row-wrap">
        <GhostBtn ariaLabel="Mark this alert as reviewed" disabled={busy} onClick={() => void answer("reviewed")}>
          Review
        </GhostBtn>
        <GhostBtn ariaLabel="Mark this alert as already accounted for" disabled={busy} onClick={() => void answer("accounted_for")}>
          Already accounted for
        </GhostBtn>
        <GhostBtn ariaLabel="Dismiss this alert" disabled={busy} onClick={() => void answer("dismissed")}>
          Dismiss
        </GhostBtn>
      </div>
      {error && <p className="error text-sm">{error}</p>}
    </div>
  );
}

export function MoneyView() {
  const router = useRouter();
  const dash = useLoad(() => getDashboard());

  if (dash.loading) return <p className="center muted" style={{ padding: "2.5rem 0" }}>Loading the books…</p>;
  if (dash.error || !dash.data) {
    return (
      <div className="center" style={{ padding: "2.5rem 0" }}>
        <p className="error">The books didn&apos;t load.</p>
        <div className="mt-3">
          <GhostBtn onClick={() => void dash.reload()}>Try again</GhostBtn>
        </div>
      </div>
    );
  }
  const d: Dashboard = dash.data;
  const counts = Object.entries(d.statusCounts);

  return (
    <div>
      <h2 className="page-title" style={{ marginTop: "1rem" }}><HeadingIcon icon="money" />Money</h2>
      <p className="page-subtitle">What&apos;s owed, what&apos;s paid, and what needs chasing.</p>
      <MoneyBoard dash={d} />
      <VoiceInvoiceCard />
      <FollowupsCard />

      <Section title="Follow-ups">
        {d.followUps.length === 0 ? (
          <p className="text-sm muted">
            Nothing waiting on you. New leads, unapproved voice-note drafts and overdue invoices
            will show up here.
          </p>
        ) : (
          <ul className="list">
            {d.followUps.map((f, i) => (
              <li key={`${f.kind}-${f.jobId ?? "none"}-${i}`}>
                <Card className={f.advisor ? "alert-card" : ""}>
                  <p className="text-sm" style={{ margin: 0 }}>
                    {f.advisor && <strong className="accent-text">Advisor: </strong>}
                    {f.text}
                  </p>
                  {f.advisor && f.alertId != null && (
                    <AnswerAlertButtons
                      alertId={f.alertId}
                      checkType={f.kind.replace("advisor_", "")}
                      jobId={f.jobId}
                      onAnswered={() => void dash.reload()}
                    />
                  )}
                  {f.kind === "sync_conflict" && (
                    <div className="mt-2">
                      <GhostBtn ariaLabel="Open sync conflicts in Setup" onClick={() => router.push("/setup/data#sync-conflicts")}>
                        Review in Setup →
                      </GhostBtn>
                    </div>
                  )}
                  {f.jobId != null && !f.advisor && (
                    <div className="mt-2">
                      <GhostBtn ariaLabel="Open that job" onClick={() => router.push(`/jobs/${f.jobId}`)}>
                        Open job →
                      </GhostBtn>
                    </div>
                  )}
                  {f.advisor && f.jobId != null && (
                    <div className="mt-2">
                      <GhostBtn ariaLabel="Open that job" onClick={() => router.push(`/jobs/${f.jobId}`)}>
                        Open job →
                      </GhostBtn>
                    </div>
                  )}
                </Card>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Unpaid invoices">
        {d.unpaid.length === 0 ? (
          <p className="text-sm muted">No open invoices. When money is owed, it&apos;s listed here.</p>
        ) : (
          <ul className="list">
            {d.unpaid.map((u) => (
              <li key={u.invoiceId}>
                <Card className="row-between-center">
                  <div>
                    <p className="font-display" style={{ fontSize: "1.125rem", lineHeight: "1.25rem", fontWeight: 600, margin: 0 }}>
                      {u.number} · {u.jobTitle}
                    </p>
                    <p className="text-sm muted" style={{ margin: 0 }}>
                      {u.customerName} · {u.status}
                    </p>
                  </div>
                  <div className="row-wrap" style={{ flexShrink: 0, flexWrap: "nowrap" }}>
                    <p className="font-display money-amt" style={{ fontSize: "1.25rem", fontWeight: 700, margin: 0 }}>
                      {money(u.balanceCents)}
                    </p>
                    <GhostBtn ariaLabel={`Open job ${u.jobTitle}`} onClick={() => router.push(`/jobs/${u.jobId}`)}>
                      Open →
                    </GhostBtn>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Jobs by stage">
        {counts.length === 0 ? (
          <p className="text-sm muted">No jobs yet.</p>
        ) : (
          <div className="row-wrap">
            {counts.map(([s, n]) => (
              <span key={s} className="chip">
                <span aria-hidden className="dot" style={{ background: STATUS_DOT[s as JobStatus] ?? "#999" }} />
                {STATUS_LABEL[s as JobStatus] ?? s}: <strong>{n}</strong>
              </span>
            ))}
          </div>
        )}
      </Section>

      <Section title="Money ledger">
        <p className="mb-2 text-xs muted">
          Every invoice, payment, refund and cost appends a line here. Lines are never edited
          or deleted — mistakes are fixed with an offsetting entry, so the trail always adds
          up.
        </p>
        {d.ledger.length === 0 ? (
          <p className="text-sm muted">Nothing yet. Create an invoice or log a cost to start the trail.</p>
        ) : (
          <ul className="divided">
            {d.ledger.map((l) => (
              <li key={l.id} className="row-between-center">
                <div>
                  <p className="text-sm" style={{ margin: 0 }}>{l.note || l.type.replace("_", " ")}</p>
                  <p className="text-xs muted" style={{ margin: 0 }}>
                    {l.type.replace("_", " ")} · {new Date(l.createdAt).toLocaleString()}
                  </p>
                </div>
                <p
                  className="font-display money-amt"
                  style={{ fontSize: "1.125rem", fontWeight: 700, margin: 0, color: l.amountCents >= 0 ? "var(--green)" : "var(--red)" }}
                >
                  {l.amountCents >= 0 ? "+" : "−"}
                  {money(Math.abs(l.amountCents))}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

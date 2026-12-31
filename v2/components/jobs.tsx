// Jobs tab — ported from the v2 client (App.tsx JobsView): money
// board, HandOff-style pipeline board, Getting Started checklist,
// filters, job list, and the new-job form. Data comes from the
// standalone server actions; offline captures go through the
// IndexedDB outbox.
"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getDashboard } from "@/lib/actions/dashboard";
import { listJobs, saveJob } from "@/lib/actions/jobs";
import { listCustomers, saveCustomer } from "@/lib/actions/customers";
import { getState, updateFeatures } from "@/lib/actions/state";
import { withTeamEnabled } from "@/lib/features";
import {
  gettingStartedDone,
  gettingStartedKeys,
  soloStageFilter,
  soloStageRows,
  type GettingStartedKey,
} from "@/lib/solo-flow";
import { useLoad, useOutbox, type CaptureFn } from "@/components/outbox-context";
import { Card, ChecklistBtn, ErrBox, GhostBtn, PrimaryBtn, StatusChip } from "@/components/ui";
import { errText, money, newClientId, STATUS_DOT, STATUS_LABEL } from "@/lib/helpers";
import type { Capture } from "@/lib/outbox";
import type { Dashboard, Job, JobStatus, Role, State } from "@/lib/types";
import { HeadingIcon } from "@/components/heading-icon";
import { primaryNextStep } from "@/lib/next-step";

export function MoneyBoard({ dash, solo }: { dash: Dashboard; solo?: boolean }) {
  // Solo Today snapshot (Rob, Dec 31, 2026): owed / paid first.
  const cells: { label: string; value: number; tone?: string }[] = solo
    ? [
        { label: "Still owed to you", value: dash.outstandingCents },
        { label: "Collected this month", value: dash.collectedMonthCents, tone: "var(--green)" },
      ]
    : [
        { label: "Collected this month", value: dash.collectedMonthCents, tone: "var(--green)" },
        { label: "Still owed", value: dash.outstandingCents },
        { label: "Profit this month", value: dash.profitMonthCents, tone: dash.profitMonthCents >= 0 ? "var(--green)" : "var(--red)" },
      ];
  return (
    <div className="money-board">
      {cells.map((c) => (
        <div key={c.label} className="money-cell">
          <p className="money-value" style={c.tone ? { color: c.tone } : undefined}>
            {money(c.value)}
          </p>
          <p className="money-label">{c.label}</p>
        </div>
      ))}
    </div>
  );
}

// HandOff-style pipeline board: every live job grouped by the stage it
// sits in, with the quote money riding on that stage. Tapping a stage
// applies the matching jobs filter below.
const PIPELINE_STAGES: JobStatus[] = [
  "lead",
  "quoted",
  "scheduled",
  "in_progress",
  "done",
  "invoiced",
  "paid",
];

export function PipelineBoard({
  jobs,
  filter,
  onSelect,
  role,
  solo,
}: {
  jobs: Job[];
  filter: string;
  onSelect: (key: string) => void;
  role: Role;
  solo?: boolean;
}) {
  if (solo) {
    const stageRows = soloStageRows(jobs);
    if (stageRows.length === 0) return null;
    const maxStageValue = Math.max(...stageRows.map((r) => r.valueCents), 1);
    return (
      <Card>
        <p className="section-title">Jobs by stage</p>
        <p className="text-xs muted">
          Lead → Estimate sent → Won → In progress → Invoice → Paid. Tap a stage to see
          just those jobs.
        </p>
        <ul className="list">
          {stageRows.map((r) => (
            <li key={r.key}>
              <button
                type="button"
                aria-label={`Show ${r.label} jobs`}
                aria-pressed={filter === soloStageFilter(r.key)}
                onClick={() => onSelect(soloStageFilter(r.key))}
                className={`pipe-row-btn ${filter === soloStageFilter(r.key) ? "active" : ""}`}
              >
                <span className="row-between-center">
                  <span className="row-wrap text-sm" style={{ fontWeight: 500 }}>
                    {r.label}
                    <span className="muted">
                      · {r.count} job{r.count === 1 ? "" : "s"}
                    </span>
                  </span>
                  <span className="font-display money-amt" style={{ fontSize: "1.125rem", fontWeight: 700 }}>
                    {money(r.valueCents)}
                  </span>
                </span>
                <span aria-hidden className="pipe-bar">
                  <span
                    style={{
                      width: `${Math.max(4, Math.round((r.valueCents / maxStageValue) * 100))}%`,
                      background: "var(--accent)",
                    }}
                  />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Card>
    );
  }
  const rows = PIPELINE_STAGES.map((s) => {
    const inStage = jobs.filter((j) => !j.archived && j.status === s);
    return {
      status: s,
      count: inStage.length,
      value: inStage.reduce((sum, j) => sum + j.quoteCents, 0),
    };
  }).filter((r) => r.count > 0);
  if (rows.length === 0) return null;
  // Field payloads carry no quote money, so their bars scale by job
  // count instead of dollars.
  const maxValue = Math.max(...rows.map((r) => (role === "office" ? r.value : r.count)), 1);
  return (
    <Card>
      <p className="section-title">Pipeline</p>
      <p className="text-xs muted">
        Every live job by stage{role === "office" ? ", with the money riding on each stage" : ""}. Tap a stage to see just
        those jobs.
      </p>
      <ul className="list">
        {rows.map((r) => (
          <li key={r.status}>
            <button
              type="button"
              aria-label={`Show ${STATUS_LABEL[r.status]} jobs`}
              aria-pressed={filter === r.status}
              onClick={() => onSelect(r.status)}
              className={`pipe-row-btn ${filter === r.status ? "active" : ""}`}
            >
              <span className="row-between-center">
                <span className="row-wrap text-sm" style={{ fontWeight: 500 }}>
                  <span aria-hidden className="dot" style={{ background: STATUS_DOT[r.status] }} />
                  {STATUS_LABEL[r.status]}
                  <span className="muted">
                    · {r.count} job{r.count === 1 ? "" : "s"}
                  </span>
                </span>
                {role === "office" && (
                  <span className="font-display money-amt" style={{ fontSize: "1.125rem", fontWeight: 700 }}>
                    {money(r.value)}
                  </span>
                )}
              </span>
              <span aria-hidden className="pipe-bar">
                <span
                  style={{
                    width: `${Math.max(4, Math.round(((role === "office" ? r.value : r.count) / maxValue) * 100))}%`,
                    background: STATUS_DOT[r.status],
                  }}
                />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function GettingStarted({
  state,
  jobs,
  hasInvoice,
  onGoTab,
  onNewJob,
}: {
  state: State | undefined;
  jobs: Job[];
  hasInvoice: boolean;
  onGoTab: (href: string) => void;
  onNewJob: () => void;
}) {
  const [dismissed, setDismissed] = useState(
    () => typeof localStorage !== "undefined" && localStorage.getItem("cc-checklist-dismissed") === "1",
  );
  const [teamBusy, setTeamBusy] = useState(false);
  const [teamError, setTeamError] = useState<string | null>(null);
  // ONE Getting Started checklist for everyone (Rob, Dec 31, 2026):
  // five steps, skippable and resumable, done state from real
  // workspace signals. Team workspaces get the invite step added —
  // never a second checklist, and Solo is never told to add a
  // teammate as a required step.
  const teamEnabled = state?.features.team ?? false;
  const done = gettingStartedDone({
    businessName: state?.businessName ?? "",
    trade: state?.trade ?? "",
    memberCount: state?.members.length ?? 1,
    guidedSetupCompleted: state?.guidedSetupCompleted ?? false,
    jobs,
    hasInvoice,
  });
  const firstJobId = jobs.find((j) => !j.archived)?.id;
  const allSteps: Record<
    GettingStartedKey,
    { label: string; hint: string; action: string; go: () => void }
  > = {
    business: {
      label: "Business name, trade & ZIP",
      hint: "Shows on estimates and invoices, and prices your area.",
      action: "Open Setup",
      go: () => onGoTab("/setup/account"),
    },
    teammate: {
      label: "Add a teammate",
      hint: "They join with your invite code and see only their jobs, never the money.",
      action: "Invite code",
      go: () => onGoTab("/setup/team"),
    },
    prices: {
      label: "Prices — markup & starter price book",
      hint: "Two minutes: your markup and example prices, edited to yours.",
      action: "Set prices",
      go: () => onGoTab("/setup/advisor"),
    },
    estimate: {
      label: "First estimate — photo, talk, or type",
      hint: "No customer or job needed to start. The Advisor drafts the lines.",
      action: "Start estimate",
      go: () => onGoTab("/estimates"),
    },
    send: {
      label: "Send it",
      hint: "Review the prices, then send the estimate to the customer.",
      action: "Open job",
      go: () => (firstJobId ? onGoTab(`/jobs/${firstJobId}?section=estimate`) : onNewJob()),
    },
    invoice: {
      label: "Invoice & how you get paid",
      hint: "Turn the finished job into an invoice and record the payment.",
      action: "Open Money",
      go: () => onGoTab("/money"),
    },
  };
  const steps = gettingStartedKeys(teamEnabled).map((k) => ({ key: k, ...allSteps[k], done: done[k] }));
  const doneCount = steps.filter((s) => s.done).length;
  if (dismissed || doneCount === steps.length) return null;

  // One tap from Just me to Me + crew: team invites + approvals on,
  // every other setting left alone, then straight to the invite
  // code. Same data, same job flow. Price doesn't change.
  const enableTeam = async () => {
    if (!state) return;
    setTeamBusy(true);
    setTeamError(null);
    try {
      await updateFeatures({
        features: withTeamEnabled(state.features),
        businessSize: "small_team",
      });
      onGoTab("/setup/team");
    } catch (e) {
      setTeamError(errText(e));
      setTeamBusy(false);
    }
  };

  return (
    <Card>
      <div className="row-between">
        <p className="section-title">
          Getting started — {doneCount} of {steps.length} done
        </p>
        <button
          type="button"
          aria-label="Hide the getting started checklist"
          className="link-btn"
          onClick={() => {
            localStorage.setItem("cc-checklist-dismissed", "1");
            setDismissed(true);
          }}
        >
          ✕
        </button>
      </div>
      <p className="text-xs muted" style={{ margin: 0 }}>
        Skip any step and come back — nothing here blocks your work.
      </p>
      <ul className="list">
        {steps.map((s) => (
          <li key={s.key} className="row-wrap" style={{ flexWrap: "nowrap" }}>
            <span aria-hidden className={`check-circle ${s.done ? "done" : ""}`}>
              {s.done ? "✓" : ""}
            </span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <p className={`text-sm ${s.done ? "strike" : ""}`} style={{ margin: 0, fontWeight: 500 }}>
                {s.label}
              </p>
              {!s.done && <p className="text-xs muted" style={{ margin: 0 }}>{s.hint}</p>}
            </div>
            {!s.done && (
              <ChecklistBtn ariaLabel={s.action} onClick={s.go}>
                {s.action}
              </ChecklistBtn>
            )}
          </li>
        ))}
      </ul>
      {!teamEnabled && state?.role === "office" && (
        <div className="mt-2">
          <p className="text-xs muted" style={{ margin: 0 }}>
            You&apos;re set up Just me, so no teammate is needed. Hiring help? One tap
            switches you to Me + crew and shows your invite code — helpers see only
            their jobs and never see the money. It doesn&apos;t change the price, and
            you can switch back anytime in Setup → Features.
          </p>
          <div className="mt-2">
            <ChecklistBtn
              ariaLabel="Add a teammate — turn on team invites"
              onClick={() => void enableTeam()}
            >
              {teamBusy ? "Turning on team…" : "Add a teammate"}
            </ChecklistBtn>
          </div>
          <ErrBox error={teamError} />
        </div>
      )}
    </Card>
  );
}

const FILTERS: { key: string; label: string; match: (j: Job) => boolean }[] = [
  { key: "active", label: "Active", match: (j) => !j.archived && !["paid", "cancelled"].includes(j.status) },
  { key: "all", label: "All", match: (j) => !j.archived },
  { key: "lead", label: "Leads", match: (j) => !j.archived && j.status === "lead" },
  { key: "quoted", label: "Quoted", match: (j) => !j.archived && j.status === "quoted" },
  { key: "scheduled", label: "Scheduled", match: (j) => !j.archived && j.status === "scheduled" },
  { key: "in_progress", label: "In progress", match: (j) => !j.archived && j.status === "in_progress" },
  { key: "done", label: "Done", match: (j) => !j.archived && j.status === "done" },
  { key: "invoiced", label: "Invoiced", match: (j) => !j.archived && j.status === "invoiced" },
  { key: "paid", label: "Paid", match: (j) => !j.archived && j.status === "paid" },
  { key: "archived", label: "Archived", match: (j) => j.archived },
];

export function JobsView() {
  const router = useRouter();
  const { capture, captures: outbox } = useOutbox();
  const [filter, setFilter] = useState("active");
  const [showForm, setShowForm] = useState(false);
  const [presetCustomerId, setPresetCustomerId] = useState<number | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const customer = Number(params.get("customer"));
    if (params.get("new") === "1" && Number.isInteger(customer) && customer > 0) {
      setPresetCustomerId(customer);
      setShowForm(true);
    }
    if (params.get("view") === "jobs") {
      // Solo bottom-nav Jobs: same Today screen, landed on the list.
      setTimeout(() => {
        document.getElementById("all-jobs")?.scrollIntoView({ block: "start" });
      }, 350);
    }
  }, []);
  const [notice, setNotice] = useState<string | null>(null);
  const stateLoad = useLoad(() => getState());
  const jobs = useLoad(() => listJobs());
  const dash = useLoad(() => getDashboard());
  const customers = useLoad(() => listCustomers());

  const state = stateLoad.data;
  const role: Role = state?.role ?? "office";
  // Solo unified flow (Rob, Dec 31, 2026): no Office/Field toggle.
  // Just me sees one flow with money; crew visibility is by role.
  const solo = Boolean(state?.isSolo) && role === "office";
  const viewRole: Role = role;

  const activeFilter = FILTERS.find((f) => f.key === filter) ?? FILTERS[0];
  const visible = (jobs.data?.jobs ?? []).filter((j) => activeFilter?.match(j) ?? true);
  const queuedJobs = outbox.filter((c) => c.kind === "job");
  const queuedCustomers = outbox.filter((c) => c.kind === "customer");

  const quickStatus = async (job: Job, next: JobStatus) => {
    await capture("status_change", { jobId: job.id, status: next, baseStatus: job.status });
    void jobs.reload();
  };

  if (stateLoad.loading) {
    return <p className="center muted" style={{ padding: "2.5rem 0" }}>Loading your workspace…</p>;
  }
  if (stateLoad.error || !state) {
    return (
      <div className="center" style={{ padding: "2.5rem 0" }}>
        <p className="error">Couldn&apos;t load the workspace.</p>
        <div className="mt-3">
          <GhostBtn onClick={() => void stateLoad.reload()}>Try again</GhostBtn>
        </div>
      </div>
    );
  }

  const followUps = dash.data?.followUps ?? [];
  const draftFollowUp = followUps.find((f) => f.kind === "drafts_waiting");
  const draftJob = (jobs.data?.jobs ?? []).find((j) => j.draftCount > 0);
  const overdueFollowUp = followUps.find(
    (f) => f.kind === "overdue_invoice" || f.kind === "advisor_unpaid_invoice",
  );
  const staleFollowUp = followUps.find((f) => f.kind === "stale_lead");
  const nextFieldJob =
    (jobs.data?.jobs ?? []).find((j) => !j.archived && j.status === "in_progress") ??
    (jobs.data?.jobs ?? []).find((j) => !j.archived && j.status === "scheduled") ??
    null;
  const nextStep = primaryNextStep({
    role,
    solo,
    guidedSetupCompleted: state.guidedSetupCompleted,
    draftApproval: draftJob
      ? { count: draftJob.draftCount, jobId: draftJob.id }
      : draftFollowUp
        ? { count: 1, jobId: draftFollowUp.jobId }
        : null,
    overdueInvoice: overdueFollowUp
      ? { jobId: overdueFollowUp.jobId, text: overdueFollowUp.text }
      : null,
    staleLead: staleFollowUp
      ? { jobId: staleFollowUp.jobId, text: staleFollowUp.text }
      : null,
    jobCount: jobs.data?.jobs.length ?? 0,
    nextJob: nextFieldJob
      ? { id: nextFieldJob.id, title: nextFieldJob.title, status: nextFieldJob.status }
      : null,
  });

  return (
    <div>
      {solo && (
        <div className="page-head">
          <h2 className="page-title"><HeadingIcon icon="briefcase" />Today</h2>
        </div>
      )}
      {solo && (
        <p className="page-subtitle">
          Estimate it, do the work, invoice it, get paid — one flow, just you.
        </p>
      )}
      <Card>
        <p className="text-xs muted" style={{ margin: 0, fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase" }}>
          Next step
        </p>
        <div className="row-between-center">
          <div style={{ flex: 1, minWidth: 0 }}>
            <p className="section-title" style={{ margin: "0.25rem 0 0" }}>{nextStep.label}</p>
            <p className="text-xs muted" style={{ margin: "0.25rem 0 0" }}>
              {nextStep.detail}
            </p>
          </div>
          <PrimaryBtn
            ariaLabel={nextStep.button}
            onClick={() => router.push(nextStep.href)}
          >
            {nextStep.button}
          </PrimaryBtn>
        </div>
        {solo ? (
          <div className="mt-3">
            <PrimaryBtn
              ariaLabel="Start estimate — photo, talk, or type"
              onClick={() => router.push("/estimates")}
            >
              ⚡ Start estimate — photo, talk, or type
            </PrimaryBtn>
          </div>
        ) : (
          nextStep.href !== "/estimates" && (
            <div className="mt-2">
              <GhostBtn
                ariaLabel="Start a quick estimate"
                onClick={() => router.push("/estimates")}
              >
                ⚡ Start estimate
              </GhostBtn>
            </div>
          )
        )}
      </Card>
      {viewRole === "office" && state.features.moneyView && dash.data && <MoneyBoard dash={dash.data} solo={solo} />}
      {jobs.data && <PipelineBoard jobs={jobs.data.jobs} filter={filter} onSelect={setFilter} role={viewRole} solo={solo} />}
      {state && (
        <p className="mt-2 text-xs muted">
          {state.jobsThisMonth} of {state.freeJobLimit} free jobs used this month.
          {state.isPaid ? " Subscription active — unlimited." : ""}
        </p>
      )}

      {role === "office" && (
        <GettingStarted
          state={state}
          jobs={jobs.data?.jobs ?? []}
          hasInvoice={(dash.data?.unpaid.length ?? 0) > 0 || (dash.data?.outstandingCents ?? 0) > 0 || (dash.data?.collectedMonthCents ?? 0) > 0}
          onGoTab={(href) => router.push(href)}
          onNewJob={() => setShowForm(true)}
        />
      )}

      <div className="page-head" id="all-jobs">
        <h2 className="page-title"><HeadingIcon icon="briefcase" />Jobs</h2>
        {showForm ? (
          <GhostBtn onClick={() => setShowForm(false)}>Close new job form</GhostBtn>
        ) : (
          <PrimaryBtn onClick={() => setShowForm(true)}>+ New job</PrimaryBtn>
        )}
      </div>
      <p className="page-subtitle">Every job from lead to paid. Open a job, edit its details, or jump straight to the estimate — your call.</p>

      {notice && <p className="notice" role="status">{notice}</p>}

      {showForm && (
        <JobForm
          presetCustomerId={presetCustomerId}
          scheduling={state.features.scheduling}
          capture={capture}
          queuedCustomers={queuedCustomers}
          onSaved={(id) => {
            setShowForm(false);
            router.push(`/jobs/${id}`);
          }}
          onQueued={() => {
            setShowForm(false);
            setNotice(
              "Saved on this phone. It will appear here as a real job as soon as it syncs — no signal needed to keep working.",
            );
          }}
        />
      )}

      {queuedJobs.length > 0 && (
        <ul className="list" aria-label="Jobs waiting to sync">
          {queuedJobs.map((c) => (
            <li key={c.clientId}>
              <Card className="card-dashed">
                <p className="font-display" style={{ fontSize: "1.25rem", lineHeight: "1.5rem", fontWeight: 600, margin: 0 }}>
                  {String(c.payload.title ?? "New job")}
                </p>
                <p className="mt-1 text-sm warn-text" style={{ fontWeight: 600, margin: 0 }}>
                  On this phone — waiting to sync
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <div className="filter-row" role="group" aria-label="Filter jobs by status">
        {FILTERS.filter((f) => state.features.scheduling || f.key !== "scheduled").map((f) => (
          <button
            key={f.key}
            type="button"
            aria-pressed={filter === f.key}
            onClick={() => setFilter(f.key)}
            className="filter-btn"
          >
            {f.label}
          </button>
        ))}
      </div>

      {jobs.loading ? (
        <p className="center muted" style={{ padding: "2rem 0" }}>Loading jobs…</p>
      ) : jobs.error ? (
        <div className="center" style={{ padding: "2rem 0" }}>
          <p className="error">Jobs didn&apos;t load.</p>
          <div className="mt-3">
            <GhostBtn onClick={() => void jobs.reload()}>Try again</GhostBtn>
          </div>
        </div>
      ) : visible.length === 0 ? (
        <Card className="center">
          <p className="font-display" style={{ fontSize: "1.25rem", fontWeight: 600, margin: 0 }}>
            No jobs here yet
          </p>
          <p className="mt-1 text-sm muted">
            {(jobs.data?.jobs.length ?? 0) === 0
              ? "Tap “+ New job” to start the first one — a lead is just a name, a job, and an address."
              : "Nothing matches this filter. Try another status."}
          </p>
          {!showForm && (
            <div className="mt-3">
              <PrimaryBtn onClick={() => setShowForm(true)}>+ New job</PrimaryBtn>
            </div>
          )}
        </Card>
      ) : (
        <ul className="list">
          {visible.map((j) => (
            <li key={j.id}>
              <Card>
                <button
                  type="button"
                  onClick={() => router.push(`/jobs/${j.id}`)}
                  aria-label={`Open job ${j.title} for ${j.customerName}`}
                  style={{ display: "block", width: "100%", textAlign: "left", background: "none", border: "none", padding: 0, color: "inherit", cursor: "pointer" }}
                >
                  <div className="row-between">
                    <p className="font-display" style={{ fontSize: "1.25rem", lineHeight: "1.5rem", fontWeight: 600, margin: 0, flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
                      {j.title}
                    </p>
                    <StatusChip status={j.status} />
                  </div>
                  <p className="mt-1 text-sm muted" style={{ margin: "0.125rem 0 0" }}>
                    {j.customerName}
                    {j.address ? ` · ${j.address}` : ""}
                    {state.features.scheduling && j.scheduledDate ? ` · ${j.scheduledDate}` : ""}
                    {j.archived ? " · Archived" : ""}
                  </p>
                  <div className="mt-2 row-wrap text-sm" style={{ gap: "0.25rem 1rem" }}>
                    {viewRole === "office" && (
                      <>
                        <span>
                          Quote <strong className="money-amt">{money(j.quoteCents)}</strong>
                        </span>
                        <span>
                          Costs <strong className="money-amt">{money(j.costCents)}</strong>
                        </span>
                        <span>
                          Profit <strong className={`money-amt ${j.profitCents >= 0 ? "ok-text" : "error"}`}>{money(j.profitCents)}</strong>
                        </span>
                      </>
                    )}
                    {j.draftCount > 0 && (
                      <span className="warn-text" style={{ fontWeight: 600 }}>
                        {j.draftCount} draft{j.draftCount === 1 ? "" : "s"} to review
                      </span>
                    )}
                  </div>
                </button>
                <div className="mt-2 row-wrap">
                  <PrimaryBtn
                    ariaLabel={`Open job ${j.title}`}
                    onClick={() => router.push(`/jobs/${j.id}`)}
                  >
                    Open job
                  </PrimaryBtn>
                  {role === "office" && (
                    <GhostBtn
                      ariaLabel={`Edit details for ${j.title}`}
                      onClick={() => router.push(`/jobs/${j.id}?section=details`)}
                    >
                      Edit details
                    </GhostBtn>
                  )}
                  {!j.archived && (
                    <GhostBtn
                      ariaLabel={`Estimate for ${j.title}`}
                      onClick={() => router.push(`/jobs/${j.id}?section=estimate`)}
                    >
                      Estimate
                    </GhostBtn>
                  )}
                  {role === "field" && j.status === "scheduled" && (
                    <GhostBtn onClick={() => void quickStatus(j, "in_progress")}>Start job</GhostBtn>
                  )}
                  {role === "field" && j.status === "in_progress" && (
                    <GhostBtn onClick={() => void quickStatus(j, "done")}>Mark done</GhostBtn>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function JobForm({
  presetCustomerId,
  scheduling,
  capture,
  queuedCustomers,
  onSaved,
  onQueued,
}: {
  presetCustomerId?: number | null;
  scheduling: boolean;
  capture: CaptureFn;
  queuedCustomers: Capture[];
  onSaved: (id: number) => void;
  onQueued: () => void;
}) {
  const customers = useLoad(() => listCustomers());
  // Select value: "id:<server id>" for saved customers, "ref:<client ref>"
  // for customers still waiting to sync from this phone.
  const [customerPick, setCustomerPick] = useState(presetCustomerId ? `id:${presetCustomerId}` : "");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [address, setAddress] = useState("");
  const [scheduledDate, setScheduledDate] = useState("");
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newAddress, setNewAddress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const list = customers.data?.customers ?? [];
  const picked = list.find((c) => `id:${c.id}` === customerPick);
  const noCustomers = list.length === 0 && queuedCustomers.length === 0 && !customers.loading;
  // Inline customer creation (Rob, Dec 31): creating a job must never
  // dead-end because no customer exists yet. "new" in the picker, or
  // having no customers at all, shows name/phone/address fields right
  // here and creates customer + job in one flow.
  const creatingNew = customerPick === "new" || noCustomers;

  const submit = async () => {
    setError(null);
    if (!creatingNew && !customerPick) {
      setError("Pick the customer this job is for, or choose New customer.");
      return;
    }
    if (creatingNew && !newName.trim()) {
      setError("Add the customer's name — that's all we need to start.");
      return;
    }
    if (!title.trim()) {
      setError("Give the job a short title, like \u201cBathroom fan install\u201d.");
      return;
    }
    const payload = {
      title: title.trim(),
      description: description.trim(),
      address: address.trim() || (creatingNew ? newAddress.trim() : ""),
      scheduledDate: scheduledDate || null,
    };
    const offline = typeof navigator !== "undefined" && !navigator.onLine;
    if (creatingNew && offline) {
      // Queue customer first, then the job behind them by client ref —
      // the sync path already resolves customerClientRef in order.
      setBusy(true);
      try {
        const custRef = newClientId();
        await capture("customer", {
          clientRef: custRef,
          name: newName.trim(),
          phone: newPhone.trim(),
          email: "",
          address: newAddress.trim(),
          notes: "",
        });
        await capture("job", {
          clientRef: newClientId(),
          customerClientRef: custRef,
          ...payload,
        });
        onQueued();
      } finally {
        setBusy(false);
      }
      return;
    }
    if (customerPick.startsWith("ref:")) {
      setBusy(true);
      await capture("job", {
        clientRef: newClientId(),
        customerClientRef: customerPick.replace("ref:", ""),
        ...payload,
      });
      setBusy(false);
      onQueued();
      return;
    }
    if (!creatingNew && offline) {
      setBusy(true);
      await capture("job", {
        clientRef: newClientId(),
        customerId: Number(customerPick.replace("id:", "")),
        ...payload,
      });
      setBusy(false);
      onQueued();
      return;
    }
    setBusy(true);
    try {
      let customerId = creatingNew ? null : Number(customerPick.replace("id:", ""));
      if (creatingNew) {
        const c = await saveCustomer({
          id: null,
          name: newName.trim(),
          phone: newPhone.trim(),
          email: "",
          address: newAddress.trim(),
          notes: "",
        });
        if (!c.ok) {
          setError(c.error);
          return;
        }
        customerId = c.id;
        // Remember the created customer so a retry (e.g. free-limit
        // refusal on the job) never creates a duplicate.
        setCustomerPick(`id:${c.id}`);
      }
      const r = await saveJob({
        id: null,
        customerId: customerId as number,
        title: payload.title,
        description: payload.description,
        address: payload.address,
        scheduledDate: payload.scheduledDate,
      });
      if (!r.ok || r.id == null) {
        setError(
          creatingNew
            ? `${r.error ?? "Couldn't save this job. Please try again."} Your customer was saved — tap Save job to try the job again.`
            : (r.error ?? "Couldn't save this job. Please try again."),
        );
        return;
      }
      onSaved(r.id);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <h3 className="section-title">New job</h3>
        <form
          className="mt-2 form-stack"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {customers.loading ? (
            <p className="text-sm muted">Loading customers…</p>
          ) : noCustomers ? (
            <p className="text-sm muted" style={{ margin: 0 }}>
              First job? Add the customer right here — name is all you need. Phone and
              address can wait.
            </p>
          ) : (
            <div>
              <label className="label" htmlFor="job-customer">Customer</label>
              <select
                id="job-customer"
                className="input"
                value={customerPick}
                onChange={(e) => {
                  setCustomerPick(e.target.value);
                  const c = list.find((x) => `id:${x.id}` === e.target.value);
                  if (c && !address) setAddress(c.address);
                }}
              >
                <option value="">Choose a customer…</option>
                <option value="new">+ New customer</option>
                {list.map((c) => (
                  <option key={c.id} value={`id:${c.id}`}>
                    {c.name}
                  </option>
                ))}
                {queuedCustomers.map((c) => (
                  <option key={c.clientId} value={`ref:${String(c.payload.clientRef ?? c.clientId)}`}>
                    {String(c.payload.name ?? "Customer")} (on this phone, not synced yet)
                  </option>
                ))}
              </select>
            </div>
          )}
          {creatingNew && !customers.loading && (
            <>
              <div>
                <label className="label" htmlFor="job-new-customer-name">Customer name</label>
                <input
                  id="job-new-customer-name"
                  className="input"
                  maxLength={120}
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Who is this job for?"
                  autoComplete="name"
                />
              </div>
              <div className="grid-2">
                <div>
                  <label className="label" htmlFor="job-new-customer-phone">Customer phone (optional)</label>
                  <input
                    id="job-new-customer-phone"
                    className="input"
                    maxLength={40}
                    type="tel"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="Phone number"
                    autoComplete="tel"
                  />
                </div>
                <div>
                  <label className="label" htmlFor="job-new-customer-address">Customer address (optional)</label>
                  <input
                    id="job-new-customer-address"
                    className="input"
                    maxLength={300}
                    value={newAddress}
                    onChange={(e) => setNewAddress(e.target.value)}
                    placeholder="Street address"
                    autoComplete="street-address"
                  />
                </div>
              </div>
            </>
          )}
          <div>
            <label className="label" htmlFor="job-title">Job title</label>
            <input
              id="job-title"
              className="input"
              maxLength={160}
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Bathroom fan, smoke detector & exterior electrical"
            />
          </div>
          <div>
            <label className="label" htmlFor="job-desc">What needs doing (optional)</label>
            <textarea
              id="job-desc"
              className="input"
              maxLength={2000}
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="grid-2">
            <div>
              <label className="label" htmlFor="job-address">Job address</label>
              <input
                id="job-address"
                className="input"
                maxLength={300}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder={picked?.address || "Street address"}
              />
            </div>
            {scheduling && (
            <div>
              <label className="label" htmlFor="job-date">Scheduled date (optional)</label>
              <input
                id="job-date"
                type="date"
                className="input"
                value={scheduledDate}
                onChange={(e) => setScheduledDate(e.target.value)}
              />
            </div>
            )}
          </div>
          <ErrBox error={error} />
          <PrimaryBtn submit ariaLabel={creatingNew ? "Create customer and job" : "Save new job"} disabled={busy}>
            {busy ? "Saving\u2026" : creatingNew ? "Create customer + job" : "Save job"}
          </PrimaryBtn>
          <p className="text-xs muted">
            No signal? Save anyway — the job stays on this phone and syncs when you&apos;re back
            in range.
          </p>
        </form>
    </Card>
  );
}

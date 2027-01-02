// Job detail — one scrolling project page: next step, job value,
// estimate, photos, field notes, costs, invoices & payments, texts,
// history. Ported from the v2 client (App.tsx JobDetail). Field vs
// office: field hides money detail and office-only actions; deletes
// and draft approvals are office-only in the standalone.
"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { getJob, archiveJob, changeJobStatus, deleteJob, duplicateJob, restoreJob, saveJob } from "@/lib/actions/jobs";
import {
  addLineItemFromPriceBook,
  addVoiceNote,
  deleteCost,
  deleteLineItem,
  deletePhoto,
  resetEstimate,
  saveLineItem,
} from "@/lib/actions/items";
import { createInvoice, issueEstimate, recordPayment, recordRefund, updateInvoiceStatus } from "@/lib/actions/money";
import { getPriceBook } from "@/lib/actions/prices";
import { deleteClientUpdate, draftClientUpdate, markUpdateSent, sendClientUpdate } from "@/lib/actions/texts";
import { listCustomers } from "@/lib/actions/customers";
import { useLoad, useOutbox, type CaptureFn } from "@/components/outbox-context";
import { Card, ErrBox, GhostBtn, PrimaryBtn, Section, StatusChip } from "@/components/ui";
import { MicButton, appendDictated } from "@/components/dictate";
import {
  errText,
  fileToResizedBase64,
  money,
  parseDollars,
  STATUS_LABEL,
  todayStr,
} from "@/lib/helpers";
import { HeadingIcon } from "@/components/heading-icon";
import { ApprovalLinkCard } from "@/components/outgoing-cards";
import type { FrozenDoc, JobDetailData, JobStatus, LineItem, Role } from "@/lib/types";

function nextStepHint(d: JobDetailData, role: Role, solo?: boolean): string {
  const j = d.job;
  if (j.archived) return "This job is archived — it's out of the working lists, but every record is kept.";
  switch (j.status) {
    case "lead":
      if (role === "field") {
        return "Talk through the work below — the office checks and prices the draft items.";
      }
      return d.totals.quoteCents <= 0
        ? "Build the estimate below — add the work and the prices."
        : "Estimate's ready. Move it to Quoted, or issue the estimate to freeze the copy you send.";
    case "quoted":
      return solo
        ? "Estimate sent. When the customer says yes, mark it Won and pick the day."
        : "When the customer says yes, schedule it and pick the day.";
    case "scheduled":
      return solo
        ? "Won. On site? Start the job, then add photos, notes and costs as you go."
        : role === "field"
        ? "On site? Start the job, then add photos, notes and costs as you go."
        : "The crew starts from the button below when they're on site.";
    case "in_progress":
      return "Add photos, field notes and costs as the work happens. Mark it done when it's finished.";
    case "done":
      return solo
        ? "Work's done — create the invoice below from the estimate."
        : role === "office"
        ? "Work's done — create the invoice below from the estimate."
        : "Work's done. The office sends the invoice from here.";
    case "invoiced":
      return solo
        ? "Invoice sent. When the money lands, record the payment below."
        : role === "office"
        ? "When the money lands, record the payment below."
        : "Invoice is out. The office records the payment when it lands.";
    case "paid":
      return "All paid up — nothing left to do on this job.";
    case "cancelled":
      return "This job was cancelled. It can be reopened as a lead if the customer comes back.";
  }
}

// HandOff-style project value card: the job's money story in one
// place — what was estimated, how much of it has been invoiced, how
// much of that has been collected, each with a progress bar, plus the
// margin (office only).
function JobValueCard({ data, role }: { data: JobDetailData; role: Role }) {
  const estimated = data.totals.quoteCents;
  const invoiced = data.invoices.reduce((s, i) => s + i.totalCents, 0);
  const collected = data.invoices.reduce((s, i) => s + i.paidCents, 0);
  const approvedCount = data.lineItems.filter((i) => i.status === "approved").length;
  const pctOf = (part: number, whole: number) =>
    whole > 0 ? Math.min(100, Math.round((part / whole) * 100)) : 0;
  const margin =
    role === "office" && estimated > 0
      ? Math.round((data.totals.profitCents / estimated) * 100)
      : null;
  return (
    <Card>
      <p className="section-title">Job value</p>
      <div className="mt-2">
        <div className="row-between-center">
          <p className="text-sm" style={{ margin: 0 }}>
            Total estimated{" "}
            <span className="muted">
              · {approvedCount} approved item{approvedCount === 1 ? "" : "s"}
            </span>
          </p>
          <p className="font-display" style={{ fontSize: "1.25rem", fontWeight: 700, margin: 0 }}>{money(estimated)}</p>
        </div>
        <div aria-hidden className="bar">
          <span style={{ width: `${pctOf(invoiced, estimated)}%`, background: "var(--silver)" }} />
        </div>
        <p className="mt-1 text-xs muted" style={{ margin: "0.125rem 0 0" }}>
          {estimated > 0
            ? `${pctOf(invoiced, estimated)}% of the estimate has been invoiced so far.`
            : "No estimate yet — build it in the Estimate section below."}
        </p>
      </div>
      <div className="mt-3">
        <div className="row-between-center">
          <p className="text-sm" style={{ margin: 0 }}>
            Total invoiced{" "}
            <span className="muted">
              · {data.invoices.length} invoice{data.invoices.length === 1 ? "" : "s"}
            </span>
          </p>
          <p className="font-display" style={{ fontSize: "1.25rem", fontWeight: 700, margin: 0 }}>{money(invoiced)}</p>
        </div>
        <div aria-hidden className="bar">
          <span className="btn-metal-accent" style={{ width: `${pctOf(collected, invoiced)}%` }} />
        </div>
        <p className="mt-1 text-xs muted" style={{ margin: "0.125rem 0 0" }}>
          {invoiced > 0
            ? `${pctOf(collected, invoiced)}% of what's invoiced has been collected.`
            : "Nothing invoiced yet — the invoice comes after the work is done."}
        </p>
      </div>
      <div className="mt-3 row-wrap text-sm" style={{ gap: "0.25rem 1rem", borderTop: "1px solid var(--border)", paddingTop: "0.5rem" }}>
        <span>
          Collected <strong className="ok-text">{money(collected)}</strong>
        </span>
        {role === "office" && (
          <>
            <span>
              Costs <strong>{money(data.totals.costCents)}</strong>
            </span>
            <span>
              Profit <strong className={data.totals.profitCents >= 0 ? "ok-text" : "error"}>{money(data.totals.profitCents)}</strong>
            </span>
            {margin !== null && (
              <span>
                Margin <strong>{margin}%</strong>
              </span>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

export function JobDetail({
  jobId,
  role,
  memberName,
  solo,
}: {
  jobId: number;
  role: Role;
  memberName: string;
  /** Solo unified flow: one scroll, no assign/invite/approve-own. */
  solo?: boolean;
}) {
  const router = useRouter();
  const { capture } = useOutbox();
  const detail = useLoad(() => getJob({ jobId }), `job-${jobId}`);
  const [error, setError] = useState<string | null>(null);
  // Section collapse + scrollspy (Rob, Dec 28, 2026): the job page
  // was an endless scroll with options hard to find. Secondary
  // sections start collapsed, the sticky chip rail jumps/opens any
  // section in one tap, and the chip for the section on screen
  // stays highlighted. Undefined = use that section's default.
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const [activeSection, setActiveSection] = useState<string>("overview");
  const jumpNavRef = useRef<HTMLDivElement | null>(null);
  const isOpen = (id: string, defaultOpen: boolean) => openSections[id] ?? defaultOpen;
  const setSectionOpen = (id: string, open: boolean) =>
    setOpenSections((prev) => (prev[id] === open ? prev : { ...prev, [id]: open }));

  // Scrollspy: highlight the chip for the section nearest the top
  // of the screen and keep that chip visible in the rail.
  useEffect(() => {
    if (!detail.data) return;
    const els = Array.from(document.querySelectorAll<HTMLElement>(".jobsec[id]"));
    if (els.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActiveSection(entry.target.id.replace("jobsec-", ""));
          }
        }
      },
      { rootMargin: "-130px 0px -55% 0px" },
    );
    els.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.data?.job.id, role]);

  useEffect(() => {
    const nav = jumpNavRef.current;
    const chip = nav?.querySelector<HTMLElement>(`[data-jump="${activeSection}"]`);
    if (!nav || !chip) return;
    nav.scrollTo({
      left: chip.offsetLeft - nav.clientWidth / 2 + chip.clientWidth / 2,
      behavior: "smooth",
    });
  }, [activeSection]);

  // Honor ?section=estimate (job-card Estimate button) and #jobsec-*
  // anchors on load: land on that section, and for the estimate put
  // the cursor in the capture box so dictation starts immediately.
  useEffect(() => {
    if (!detail.data) return;
    const params = new URLSearchParams(window.location.search);
    const section = params.get("section") ?? window.location.hash.replace("#jobsec-", "");
    if (!section) return;
    setSectionOpen(section, true);
    setActiveSection(section);
    const t = setTimeout(() => {
      document
        .getElementById(`jobsec-${section}`)
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
      if (section === "estimate") {
        document.getElementById("estimate-capture-note")?.focus({ preventScroll: true });
      }
      if (section === "notes") {
        document.getElementById("voice-note")?.focus({ preventScroll: true });
      }
    }, 150);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.data?.job.id]);
  const [statusBusy, setStatusBusy] = useState(false);

  const onBack = () => router.push("/jobs");

  const moveStatus = async (next: JobStatus) => {
    setStatusBusy(true);
    setError(null);
    try {
      await changeJobStatus({ jobId, status: next });
      void detail.reload();
    } catch (e) {
      setError(errText(e));
    } finally {
      setStatusBusy(false);
    }
  };

  if (detail.loading) return <p className="center muted" style={{ padding: "2.5rem 0" }}>Loading job…</p>;
  if (detail.error || !detail.data) {
    return (
      <div className="center" style={{ padding: "2.5rem 0" }}>
        <p className="error">This job didn&apos;t load.</p>
        <div className="mt-3 row-wrap" style={{ justifyContent: "center" }}>
          <GhostBtn onClick={() => void detail.reload()}>Try again</GhostBtn>
          <GhostBtn onClick={onBack}>Back to jobs</GhostBtn>
        </div>
      </div>
    );
  }

  const d = detail.data;
  const j = d.job;

  // Sticky one-row chip rail under the header (Rob, Dec 28, 2026):
  // swipe the rail sideways, tap a chip, land on that section with
  // it opened. Short labels so the rail stays one row on a phone.
  const jumpSections: { id: string; label: string }[] = solo
    ? [
        { id: "overview", label: "Next step" },
        { id: "estimate", label: "Estimate" },
        { id: "photos", label: "Photos & notes" },
        { id: "invoices", label: "Invoice" },
        { id: "details", label: "Customer" },
        { id: "history", label: "History" },
        { id: "costs", label: "Costs" },
        ...(d.features.customerTexts ? [{ id: "texts", label: "Texts" }] : []),
        { id: "manage", label: "Manage" },
      ]
    : [
    { id: "overview", label: "Overview" },
    { id: "estimate", label: "Estimate" },
    { id: "photos", label: "Photos" },
    { id: "notes", label: "Updates" },
    { id: "costs", label: "Costs" },
    ...(role === "office"
      ? [
          { id: "invoices", label: "Invoices" },
          ...(d.features.customerTexts ? [{ id: "texts", label: "Texts" }] : []),
          { id: "details", label: "Details" },
        ]
      : []),
    { id: "history", label: "History" },
    ...(role === "office" ? [{ id: "manage", label: "Manage" }] : []),
      ];
  const jumpTo = (id: string) => {
    setSectionOpen(id, true);
    setActiveSection(id);
    // Wait a tick so a collapsed section opens before we scroll to it.
    requestAnimationFrame(() => {
      document.getElementById(`jobsec-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

  return (
    <div>
      <button type="button" onClick={onBack} aria-label="Back to jobs list" className="link-btn" style={{ marginTop: "0.75rem" }}>
        ← All jobs
      </button>
      <div className="mt-1 row-between">
        <div style={{ minWidth: 0 }}>
          <h2 className="job-title"><HeadingIcon icon="wrench" />{j.title}</h2>
          <p className="mt-1 text-sm muted" style={{ margin: "0.25rem 0 0" }}>
            {j.customerName}
            {j.address ? ` · ${j.address}` : ""}
            {d.features.scheduling && j.scheduledDate ? ` · Scheduled ${j.scheduledDate}` : ""}
          </p>
          {j.description && <p className="mt-1 text-sm" style={{ margin: "0.25rem 0 0" }}>{j.description}</p>}
        </div>
        <StatusChip status={j.status} />
      </div>

      <ErrBox error={error} />

      <nav aria-label="Sections of this job" className="jump-nav">
        <div className="jump-rail" ref={jumpNavRef}>
          {jumpSections.map((s) => (
            <button
              key={s.id}
              type="button"
              data-jump={s.id}
              aria-label={`Jump to the ${s.label} section`}
              aria-current={activeSection === s.id ? "true" : undefined}
              onClick={() => jumpTo(s.id)}
              className={`jump-btn${activeSection === s.id ? " jump-btn-active" : ""}`}
            >
              {s.label}
            </button>
          ))}
        </div>
      </nav>

      <div id="jobsec-overview" className="jobsec" />

      {/* Next step = status progression only. The Estimate section
          below is the one working area (talk it through, draft items,
          photos) and Field notes holds dictation — no second set of
          estimate/dictate buttons up here. The jump nav above reaches
          either section in one tap. */}
      <Card className="card-accent-border">
        <p className="section-title" style={{ fontSize: "1rem" }}>Next step — {STATUS_LABEL[j.status]}</p>
        <p className="mt-1 text-sm" style={{ margin: "0.125rem 0 0" }}>{nextStepHint(d, role, solo)}</p>
        {!j.archived && (() => {
          const draftCount = d.lineItems.filter((i) => i.status === "draft").length;
          const approvedCount = d.lineItems.filter((i) => i.status === "approved").length;
          const primary =
            draftCount > 0
              ? { label: `Review ${draftCount} draft line${draftCount === 1 ? "" : "s"}`, go: () => jumpTo("estimate") }
              : j.status === "lead" && approvedCount === 0
                ? { label: "Describe the job", go: () => { jumpTo("estimate"); setTimeout(() => document.getElementById("estimate-capture-note")?.focus({ preventScroll: true }), 350); } }
                : j.status === "lead" && approvedCount > 0
                  ? { label: solo ? "Review & send estimate" : "Send estimate", go: () => jumpTo("estimate") }
                  : j.status === "in_progress"
                    ? { label: "Add job update", go: () => jumpTo(solo ? "photos" : "notes") }
                    : j.status === "done" && role === "office"
                      ? { label: "Create invoice", go: () => jumpTo("invoices") }
                      : j.status === "invoiced" && role === "office"
                        ? { label: "Record payment", go: () => jumpTo("invoices") }
                        : null;
          return primary ? (
            <div className="mt-3">
              <PrimaryBtn ariaLabel={primary.label} onClick={primary.go}>
                👉 {primary.label}
              </PrimaryBtn>
            </div>
          ) : j.status === "quoted" ? (
            <p className="mt-2 text-sm muted">Waiting on the customer — nothing you have to do right now.</p>
          ) : null;
        })()}
        {!j.archived && j.allowedNext.length > 0 && (
          <details className="mt-3">
            <summary className="text-sm muted" style={{ cursor: "pointer" }}>
              Change status by hand
            </summary>
            <div className="mt-2 row-wrap">
              {j.allowedNext.map((next) => (
                <GhostBtn
                  key={next}
                  ariaLabel={`Move job to ${STATUS_LABEL[next]}`}
                  disabled={statusBusy}
                  onClick={() => void moveStatus(next)}
                >
                  → {STATUS_LABEL[next]}
                </GhostBtn>
              ))}
            </div>
            <p className="mt-2 text-xs muted">
              Status usually moves on its own as you work. Use this only to fix a mistake or cancel.
            </p>
          </details>
        )}
      </Card>

      {role === "office" && (d.lineItems.some((i) => i.status === "approved") || d.invoices.length > 0) && <JobValueCard data={d} role={role} />}

      {/* Solo order (Rob, Dec 31, 2026): Estimate → Photos & notes →
          Invoice & payment → Customer → History, extras after.
          Team order unchanged (order only set for solo). */}
      <div style={{ display: "flex", flexDirection: "column" }}>
      <JobSection
        id="estimate"
        order={solo ? 1 : undefined}
        title="Estimate"
        summary={
          `${count(d.lineItems.filter((i) => i.status === "draft").length, "draft", "drafts")} · ${count(d.lineItems.filter((i) => i.status === "approved").length, "approved", "approved")}${role === "office" ? ` · ${money(d.totals.quoteCents)}` : ""}`
        }
        open={isOpen("estimate", true)}
        onToggle={(open) => setSectionOpen("estimate", open)}
      >
        <QuoteSection
          jobId={jobId}
          data={d}
          role={role}
          solo={solo}
          memberName={memberName}
          capture={capture}
          onChange={() => void detail.reload()}
        />
      </JobSection>
      <JobSection
        id="photos"
        order={solo ? 2 : undefined}
        title={solo ? "Photos & notes" : "Photos"}
        summary={
          solo
            ? `${count(d.photos.length, "photo", "photos")} · ${count(d.voiceNotes.length, "note", "notes")}`
            : count(d.photos.length, "photo", "photos")
        }
        open={isOpen("photos", true)}
        onToggle={(open) => setSectionOpen("photos", open)}
      >
        <PhotosSection jobId={jobId} data={d} role={role} capture={capture} onChange={() => void detail.reload()} />
        {solo && (
          <VoiceSection jobId={jobId} data={d} memberName={memberName} capture={capture} onChange={() => void detail.reload()} />
        )}
      </JobSection>
      {!solo && (
        <JobSection
          id="notes"
          title="Job updates"
          summary={count(d.voiceNotes.length, "note", "notes")}
          open={isOpen("notes", true)}
          onToggle={(open) => setSectionOpen("notes", open)}
        >
          <VoiceSection jobId={jobId} data={d} memberName={memberName} capture={capture} onChange={() => void detail.reload()} />
        </JobSection>
      )}
      <JobSection
        id="costs"
        order={solo ? 6 : undefined}
        title="Costs"
        summary={
          role === "office"
            ? `${money(d.totals.costCents)} · ${count(d.costs.length, "cost", "costs")}`
            : count(d.costs.length, "cost", "costs")
        }
        open={isOpen("costs", d.costs.length > 0)}
        onToggle={(open) => setSectionOpen("costs", open)}
      >
        <CostsSection jobId={jobId} data={d} role={role} capture={capture} onChange={() => void detail.reload()} />
      </JobSection>
      {role === "office" && (
        <JobSection
          id="invoices"
        order={solo ? 3 : undefined}
          title={solo ? "Invoice & payment" : "Invoices & payments"}
          summary={count(d.invoices.length, "invoice", "invoices")}
          open={isOpen(
            "invoices",
            d.invoices.length > 0 || ["done", "invoiced", "paid"].includes(j.status),
          )}
          onToggle={(open) => setSectionOpen("invoices", open)}
        >
          <InvoiceSection jobId={jobId} data={d} solo={solo} onChange={() => void detail.reload()} />
        </JobSection>
      )}
      {role === "office" && d.features.customerTexts && (
        <JobSection
          id="texts"
        order={solo ? 7 : undefined}
          title="Text the customer"
          summary={count(d.updates.length, "draft", "drafts")}
          open={isOpen("texts", false)}
          onToggle={(open) => setSectionOpen("texts", open)}
        >
          <ClientTextsSection jobId={jobId} data={d} onChange={() => void detail.reload()} />
        </JobSection>
      )}
      {role === "office" && (
        <JobSection
          id="details"
        order={solo ? 4 : undefined}
          title={solo ? "Customer" : "Job details & schedule"}
          summary={solo ? j.customerName : j.scheduledDate ? `Scheduled ${j.scheduledDate}` : undefined}
          open={isOpen("details", false)}
          onToggle={(open) => setSectionOpen("details", open)}
        >
          <EditJobSection data={d} onChange={() => void detail.reload()} />
        </JobSection>
      )}
      <JobSection
        id="history"
        order={solo ? 5 : undefined}
        title="History — what happened on this job"
        summary={count(d.events.length, "event", "events")}
        open={isOpen("history", false)}
        onToggle={(open) => setSectionOpen("history", open)}
      >
        <HistorySection data={d} />
      </JobSection>
      {role === "office" && (
        <JobSection
          id="manage"
        order={solo ? 8 : undefined}
          title="Job actions"
          summary="Duplicate · archive · delete"
          open={isOpen("manage", false)}
          onToggle={(open) => setSectionOpen("manage", open)}
          hideInnerTitle
        >
          <JobActionsCard
            jobId={jobId}
            data={d}
            onJump={jumpTo}
            onChange={() => void detail.reload()}
            onDuplicated={(id) => router.push(`/jobs/${id}`)}
          />
          <JobSettingsSection jobId={jobId} data={d} onDeleted={onBack} onChange={() => void detail.reload()} />
        </JobSection>
      )}
      </div>
    </div>
  );
}


// Collapsible job section: one tappable header row (icon + title +
// count summary + chevron) so a closed section is a single line
// instead of a screen of scroll. Children stay mounted while
// closed (hidden, not unmounted) so half-typed forms survive a
// collapse. The inner Section's own heading is hidden — this
// header replaces it, same icon/title either way.
function JobSection({
  id,
  title,
  summary,
  open,
  onToggle,
  hideInnerTitle,
  order,
  children,
}: {
  id: string;
  title: string;
  summary?: string;
  open: boolean;
  onToggle: (open: boolean) => void;
  hideInnerTitle?: boolean;
  order?: number;
  children: React.ReactNode;
}) {
  return (
    <div id={`jobsec-${id}`} className="jobsec" style={order != null ? { order } : undefined}>
      <button
        type="button"
        className="jobsec-head"
        aria-expanded={open}
        aria-label={`${open ? "Collapse" : "Expand"} the ${title} section`}
        onClick={() => onToggle(!open)}
      >
        <span className="jobsec-head-title">
          <HeadingIcon title={title} />
          {title}
        </span>
        {summary && <span className="jobsec-head-summary">{summary}</span>}
        <span aria-hidden className={`jobsec-chevron${open ? " jobsec-chevron-open" : ""}`}>
          ▾
        </span>
      </button>
      <div className={`jobsec-body${hideInnerTitle ? " jobsec-hide-title" : ""}`} hidden={!open}>
        {children}
      </div>
    </div>
  );
}

// --- Job actions (not estimate-gated) ------------------------------------------

function JobActionsCard({
  jobId,
  data,
  onJump,
  onChange,
  onDuplicated,
}: {
  jobId: number;
  data: JobDetailData;
  onJump: (id: string) => void;
  onChange: () => void;
  onDuplicated: (id: number) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const j = data.job;
  const run = async (fn: () => Promise<unknown>, after?: (r: never) => void) => {
    setBusy(true);
    setError(null);
    try {
      const r = await fn();
      after?.(r as never);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <p className="section-title" style={{ fontSize: "1rem" }}>Job actions</p>
      <p className="mt-1 text-sm muted">
        Fix a mistake or change your mind anytime — you don&apos;t have to go through the
        estimate to touch this job.
      </p>
      <ErrBox error={error} />
      <div className="mt-2 row-wrap">
        <PrimaryBtn ariaLabel="Edit job details" onClick={() => onJump("details")}>
          Edit details
        </PrimaryBtn>
        <GhostBtn ariaLabel="Go to the estimate" onClick={() => onJump("estimate")}>
          Estimate
        </GhostBtn>
        <GhostBtn
          ariaLabel="Duplicate this job"
          disabled={busy}
          onClick={() => void run(async () => {
            const r = await duplicateJob({ jobId });
            if (!r.ok || r.id == null) throw new Error(r.error ?? "Couldn't duplicate this job.");
            return r;
          }, (r: { id: number }) => onDuplicated(r.id))}
        >
          {busy ? "Working…" : "Duplicate job"}
        </GhostBtn>
        {j.archived ? (
          <GhostBtn
            ariaLabel="Bring this job back from the archive"
            disabled={busy}
            onClick={() => void run(() => restoreJob({ jobId }), onChange)}
          >
            Bring it back
          </GhostBtn>
        ) : (
          <GhostBtn
            ariaLabel="Archive this job"
            disabled={busy}
            onClick={() => void run(() => archiveJob({ jobId }), onChange)}
          >
            Archive
          </GhostBtn>
        )}
        <GhostBtn ariaLabel="Delete options for this job" onClick={() => onJump("manage")}>
          Delete…
        </GhostBtn>
      </div>
      <p className="mt-2 text-xs muted">
        Duplicate copies the customer, details and estimate items into a fresh lead — invoices,
        payments, costs and photos stay on this job only.
      </p>
    </Card>
  );
}

// --- Estimate / line items ----------------------------------------------------

function QuoteSection({
  jobId,
  data,
  role,
  solo,
  memberName,
  capture,
  onChange,
}: {
  jobId: number;
  data: JobDetailData;
  role: Role;
  solo?: boolean;
  memberName: string;
  capture: CaptureFn;
  onChange: () => void;
}) {
  const priceBook = useLoad(() => getPriceBook());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pbItemId, setPbItemId] = useState<number | "">("");
  const [pbQty, setPbQty] = useState("1");
  const [busy, setBusy] = useState(false);
  const [captureText, setCaptureText] = useState("");
  const captureTextRef = useRef("");
  const [readyToDraft, setReadyToDraft] = useState(false);
  const [captureBusy, setCaptureBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const captureFileRef = useRef<HTMLInputElement>(null);
  const [advisorQuestions, setAdvisorQuestions] = useState<string[]>([]);
  const [advisorAnswers, setAdvisorAnswers] = useState<string[]>([]);
  const [visibleInPhoto, setVisibleInPhoto] = useState<string[]>([]);
  const [cannotVerify, setCannotVerify] = useState<string[]>([]);
  const [checkedSummary, setCheckedSummary] = useState("");
  const [advisorWarnings, setAdvisorWarnings] = useState<string[]>([]);

  // Capture-first: talk/type the scope (dimensions, materials, hours),
  // snap photos, one tap drafts the items for office review.
  const draftFromCapture = async (extraAnswers?: string) => {
    const hasPhotos = data.photos.length > 0;
    if (!captureText.trim() && !hasPhotos && !extraAnswers) {
      setError("Talk or type the work first, or add photos — what, how big, what materials, how long.");
      return;
    }
    const transcript = [
      captureText.trim() || "Draft the estimate from the job photos.",
      extraAnswers ?? "",
    ]
      .filter(Boolean)
      .join("\n");
    setCaptureBusy(true);
    setError(null);
    try {
      if (typeof navigator !== "undefined" && navigator.onLine) {
        // Direct call so Advisor questions come straight back to this
        // screen. Photos already on the job (latest 4) ride along.
        const r = await addVoiceNote({ jobId, transcript, memberName });
        setAdvisorQuestions(r.questions ?? []);
        setAdvisorAnswers((r.questions ?? []).map(() => ""));
        setVisibleInPhoto(r.visibleInPhoto ?? []);
        setCannotVerify(r.cannotVerify ?? []);
        setCheckedSummary(r.checkedSummary ?? "");
        setAdvisorWarnings(r.warnings ?? []);
        setNotice(
          r.aiNote ??
            ((r.questions ?? []).length > 0 && r.draftsCreated === 0
              ? `Got it. Advisor needs ${(r.questions ?? []).length} answer${(r.questions ?? []).length === 1 ? "" : "s"} before pricing this — answer below, then re-draft.`
              : `${r.draftsCreated} draft line${r.draftsCreated === 1 ? "" : "s"} drafted${r.photosUsed > 0 ? ` using ${r.photosUsed} job photo${r.photosUsed === 1 ? "" : "s"}` : ""} — ${solo ? "check these prices" : "office checks and prices them"} below before sending. Photo lines are marked unverified.`),
        );
        setTimeout(() => {
          document.getElementById((r.questions ?? []).length > 0 ? "advisor-questions" : "draft-review")
            ?.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 400);
      } else {
        await capture("voice_note", { jobId, transcript, memberName });
        setNotice(
          "Saved offline — the draft (with job photos) is created when this syncs. Advisor questions land in the job history.",
        );
      }
      setCaptureText("");
      captureTextRef.current = "";
      setReadyToDraft(false);
    } catch (e) {
      setError(errText(e));
    } finally {
      setCaptureBusy(false);
      onChange();
    }
  };

  const redraftWithAnswers = async () => {
    const pairs = advisorQuestions
      .map((q, i) => (advisorAnswers[i]?.trim() ? `Q: ${q} A: ${advisorAnswers[i].trim()}` : ""))
      .filter(Boolean);
    if (pairs.length === 0) {
      setError("Answer at least one Advisor question, then re-draft.");
      return;
    }
    await draftFromCapture(`Answers to Advisor questions:\n${pairs.join("\n")}`);
  };

  const capturePhotos = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setPhotoBusy(true);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        const { dataBase64, mimeType } = await fileToResizedBase64(file);
        await capture("photo", { jobId, photoKind: "site", caption: "", dataBase64, mimeType });
      }
      setNotice("Photos saved to this job — they sync with the estimate.");
      onChange();
    } catch (e) {
      setError(errText(e));
    } finally {
      setPhotoBusy(false);
      if (captureFileRef.current) captureFileRef.current.value = "";
    }
  };

  const fromBook = async () => {
    if (pbItemId === "") return;
    setBusy(true);
    setError(null);
    try {
      await addLineItemFromPriceBook({ jobId, priceBookItemId: Number(pbItemId), qty: Number(pbQty) || 1 });
      onChange();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const issue = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await issueEstimate({ jobId });
      onChange();
      setNotice(`${r.number} issued at ${money(r.totalCents)} — that copy is frozen. Editing the items below won't change it.`);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  // Solo Review & send: freeze the customer copy and draft the
  // customer text in one tap (no approve-own step, no second hunt
  // through sections). Draft lines must be checked first.
  const reviewAndSend = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await issueEstimate({ jobId });
      if (!data.updates.some((u) => u.kind === "estimate")) {
        await draftClientUpdate({ jobId, kind: "estimate", message: "" });
      }
      onChange();
      setNotice(
        `${r.number} ready at ${money(r.totalCents)} — copy frozen and your customer text is drafted in Texts below to copy or open in Messages.`,
      );
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const draftEstimateText = async () => {
    setBusy(true);
    setError(null);
    try {
      await draftClientUpdate({ jobId, kind: "estimate", message: "" });
      setNotice("Customer text drafted — it's waiting in the Texts section below to copy or open in Messages.");
      onChange();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const drafts = data.lineItems.filter((i) => i.status === "draft");
  const approved = data.lineItems.filter((i) => i.status === "approved");
  const bookItems = priceBook.data?.activeItems ?? [];
  const estimates = data.documents.filter((doc) => doc.kind === "estimate");

  return (
    <Section title="Estimate">
      <ErrBox error={error} />
      {notice && <p className="notice" role="status" style={{ marginBottom: "0.5rem" }}>{notice}</p>}
      <Card className="card-accent-border">
        <p className="section-title" style={{ fontSize: "1rem" }}>Describe the job — Advisor drafts the estimate</p>
        <p className="mt-1 text-sm muted">
          Add photos of the work, tap the mic and walk the job out loud: what needs
          doing, sizes, materials, roughly how long. One tap drafts the estimate items
          from the photos and your words, and Advisor asks a couple of questions about{" "}
          {solo ? "anything it can't verify. You check the prices before anything goes out." : "anything it can't verify. The office checks and prices them."}
        </p>
        <label className="label capture-label" htmlFor="estimate-capture-note">
          ✏️ Type here — the work, in your words
        </label>
        <textarea
          id="estimate-capture-note"
          className="input capture-input"
          rows={4}
          value={captureText}
          onChange={(e) => {
            setCaptureText(e.target.value);
            captureTextRef.current = e.target.value;
          }}
          placeholder="Example: Replace the bathroom fan, about two hours. Fan unit was $89, vent kit $24. Also patch the drywall around it, roughly 2 by 2 feet."
        />
        <div className="mt-2 row-wrap">
          <MicButton
            label="estimate"
            onAppend={(chunk) => {
              captureTextRef.current = appendDictated(captureTextRef.current, chunk);
              setCaptureText(captureTextRef.current);
            }}
            onStop={({ manual }) => {
              // No auto-draft: words land, Rob checks them, then taps.
              if (manual && captureTextRef.current.trim()) {
                setReadyToDraft(true);
                setNotice("Got it — check the words above, then tap Draft estimate items.");
              }
            }}
          />
          {(captureText.trim() || data.photos.length > 0 || readyToDraft) ? (
            <PrimaryBtn ariaLabel="Draft estimate items from this note" disabled={captureBusy} onClick={() => void draftFromCapture()}>
              {captureBusy ? "Drafting…" : "👉 Draft estimate items"}
            </PrimaryBtn>
          ) : (
            <span className="text-sm muted" style={{ alignSelf: "center" }}>
              Talk, type, or add photos first — then the draft button appears here.
            </span>
          )}
          <GhostBtn ariaLabel="Add job photos to the estimate" disabled={photoBusy} onClick={() => captureFileRef.current?.click()}>
            {photoBusy ? "Saving photos…" : "📷 Add photos"}
          </GhostBtn>
          <input
            ref={captureFileRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden-input"
            aria-label="Choose estimate photo files"
            onChange={(e) => void capturePhotos(e.target.files)}
          />
        </div>
        <p className="mt-2 text-xs muted">
          {solo
            ? "Suggested prices are flagged “check this price” below — nothing goes to the customer until you review and send."
            : "Prices only come from what you say or the price book — never made up. Anything unpriced is flagged for the office below."}
        </p>
      </Card>
      {(advisorQuestions.length > 0 || visibleInPhoto.length > 0 || cannotVerify.length > 0 || checkedSummary) && (
        <Card className="card-accent-border">
          <div id="advisor-questions" />
          <p className="section-title" style={{ fontSize: "1rem" }}>{advisorQuestions.length > 0 ? "Answer these first — then Advisor can price it" : "Advisor checked"}</p>
          {checkedSummary && <p className="mt-1 text-sm muted" style={{ margin: "0.25rem 0 0" }}>{checkedSummary}</p>}
          {advisorWarnings.length > 0 && (
            <ul className="mt-2 text-sm" style={{ margin: "0.5rem 0 0", paddingLeft: "1.1rem" }}>
              {advisorWarnings.map((w) => <li key={w}>⚠️ {w}</li>)}
            </ul>
          )}
          {visibleInPhoto.length > 0 && (
            <p className="text-sm"><strong>Visible in photo:</strong> {visibleInPhoto.join("; ")}</p>
          )}
          {cannotVerify.length > 0 && (
            <p className="text-sm"><strong>Can&apos;t verify from photos:</strong> {cannotVerify.join("; ")}</p>
          )}
          {advisorQuestions.map((q, i) => (
            <div key={i} className="mt-2">
              <label className="label" htmlFor={`advisor-q-${i}`}>{q}</label>
              <input
                id={`advisor-q-${i}`}
                className="input"
                value={advisorAnswers[i] ?? ""}
                onChange={(e) =>
                  setAdvisorAnswers((prev) => prev.map((a, j) => (j === i ? e.target.value : a)))
                }
                placeholder="Your answer"
              />
            </div>
          ))}
          {advisorQuestions.length > 0 && (
            <div className="mt-2">
              {advisorAnswers.some((a) => a.trim()) ? (
                <PrimaryBtn ariaLabel="Re-draft estimate with answers" disabled={captureBusy} onClick={() => void redraftWithAnswers()}>
                  {captureBusy ? "Drafting…" : "👉 Re-draft with answers"}
                </PrimaryBtn>
              ) : (
                <p className="text-sm muted" style={{ margin: 0 }}>Answer at least one, then the re-draft button appears here.</p>
              )}
            </div>
          )}
        </Card>
      )}
      {drafts.length > 0 && (
        <div id="draft-review" className="card card-accent-border" style={{ marginBottom: "0.75rem" }}>
          <p className="section-title" style={{ fontSize: "1rem" }}>{solo ? "Check these prices" : "Draft items — office review"}</p>
          <p className="text-xs muted">
            {solo
              ? "Lines flagged “needs a price” had no price stated, and “suggested” ranges are Advisor estimates — check each price, fix anything off, then use it. Nothing here reaches the customer until you review and send, and drafts never count toward job totals."
              : "Drafted from field notes, the price book, or added by the field crew. Lines flagged “needs a price” had no price stated, and “suggested” ranges are Advisor estimates — set or fix the price, then approve. Nothing here reaches a customer until the office approves it, and drafts never count toward job totals."}
          </p>
          {role !== "office" && (
            <p className="text-xs muted">Only the office can approve or reject drafts.</p>
          )}
          <ul className="list">
            {drafts.map((i) => (
              <DraftRow key={i.id} jobId={jobId} item={i} role={role} solo={solo} onDone={onChange} />
            ))}
          </ul>
        </div>
      )}

      {approved.length === 0 ? (
        <p className="text-sm muted">
          {solo
            ? "No items yet. Talk it through above and the Advisor drafts them, or add items by hand below."
            : "No approved items yet. Talk it through above and the Advisor drafts them, or add items by hand below."}
        </p>
      ) : (
        <ul className="list">
          {approved.map((i, idx) => (
            <ApprovedRow key={i.id} jobId={jobId} item={i} index={idx} role={role} onDone={onChange} />
          ))}
        </ul>
      )}

      {role === "office" && data.lineItems.length > 0 && (
        <EstimateReviseCard jobId={jobId} data={data} onChange={onChange} />
      )}

      <LineItemForm jobId={jobId} role={role} onDone={onChange} />

      {data.features.priceBook && bookItems.length > 0 && (
        <Card>
          <p className="section-title" style={{ fontSize: "1rem" }}>Add from price book</p>
          <div className="mt-2 form-row">
            <div style={{ minWidth: "10rem", flex: 1 }}>
              <label className="label" htmlFor="pb-pick">Price book item</label>
              <select
                id="pb-pick"
                className="input"
                value={pbItemId}
                onChange={(e) => setPbItemId(e.target.value === "" ? "" : Number(e.target.value))}
              >
                <option value="">Choose…</option>
                {bookItems.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.description}
                    {role === "office" ? ` — ${money(b.unitPriceCents)}/${b.unit}` : ` (per ${b.unit})`}
                  </option>
                ))}
              </select>
            </div>
            <div style={{ width: "5rem" }}>
              <label className="label" htmlFor="pb-qty">Qty</label>
              <input id="pb-qty" className="input" inputMode="decimal" value={pbQty} onChange={(e) => setPbQty(e.target.value)} />
            </div>
            <PrimaryBtn ariaLabel="Add price book item to quote" disabled={pbItemId === "" || busy} onClick={() => void fromBook()}>
              Add
            </PrimaryBtn>
          </div>
          {role !== "office" && (
            <p className="mt-2 text-xs muted">Field adds go to the office for review before they count.</p>
          )}
        </Card>
      )}

      {role === "office" && approved.length > 0 && (
        <Card>
          <p className="section-title" style={{ fontSize: "1rem" }}>{solo ? "Review & send" : "Send this estimate"}</p>
          <p className="mt-1 text-sm muted">
            {solo
              ? `Check the lines and prices above (${money(data.totals.quoteCents)}), then review & send — that freezes the exact copy the customer gets and drafts your text to them. Editing afterwards won't change the sent copy.`
              : `Issuing freezes the exact copy the customer gets — lines and prices as they are right now (${money(data.totals.quoteCents)}). You can keep editing the working items afterwards; the issued copy never changes.`}
          </p>
          <div className="mt-2">
            <PrimaryBtn
              ariaLabel={solo ? "Review and send estimate — freeze a copy and draft the customer text" : "Issue estimate — freeze a copy of these line items"}
              disabled={busy || (solo && drafts.length > 0)}
              onClick={() => void (solo ? reviewAndSend() : issue())}
            >
              {busy ? (solo ? "Sending…" : "Issuing…") : solo ? "Review & send estimate" : "Issue estimate"}
            </PrimaryBtn>
            {solo && drafts.length > 0 && (
              <p className="mt-1 text-xs muted">
                {drafts.length} draft line{drafts.length === 1 ? "" : "s"} still to check above — use or remove {drafts.length === 1 ? "it" : "them"} before sending.
              </p>
            )}
          </div>
          {estimates.length > 0 && (
            <div className="mt-3" style={{ borderTop: "1px solid var(--border)", paddingTop: "0.75rem" }}>
              <p className="section-title" style={{ fontSize: "1rem" }}>What happens next</p>
              <ul className="list text-sm">
                <li>✓ Estimate issued — {estimates[0]?.number} is frozen and ready to send.</li>
                <li>
                  {data.updates.some((u) => u.kind === "estimate" && u.status === "sent")
                    ? "✓ Customer text sent."
                    : data.updates.some((u) => u.kind === "estimate")
                      ? "Customer text is drafted below — copy it or open it in Messages to send."
                      : "Next: text the customer that the estimate is ready."}
                </li>
                <li className="muted">
                  Or send the customer approval link below — they review the frozen
                  estimate and sign with their name. Deposit is paid to you directly;
                  FieldNDesk doesn&apos;t collect it.
                </li>
                <li className="muted">
                  No reply in a few days? A follow-up draft will be waiting on the
                  Money tab — you tap Send, nothing goes out on its own.
                </li>
              </ul>
              {!data.updates.some((u) => u.kind === "estimate") && (
                <div className="mt-2">
                  <GhostBtn ariaLabel="Draft the estimate-ready customer text" disabled={busy} onClick={() => void draftEstimateText()}>
                    Draft customer text
                  </GhostBtn>
                </div>
              )}
            </div>
          )}
        </Card>
      )}

      {role === "office" && approved.length > 0 && (
        <ApprovalLinkCard
          jobId={jobId}
          customerName={data.job.customerName}
          customerEmail={data.job.customerEmail}
          customerPhone={data.job.customerPhone}
          totalCents={data.totals.quoteCents}
          onChange={onChange}
        />
      )}

      {role === "office" && estimates.length > 0 && (
        <div className="mt-3 list">
          {estimates.map((doc) => (
            <FrozenDocCard key={doc.id} doc={doc} />
          ))}
        </div>
      )}
    </Section>
  );
}


function EstimateReviseCard({ jobId, data, onChange }: { jobId: number; data: JobDetailData; onChange: () => void }) {
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const hasInvoice = data.invoices.length > 0;
  const hasFrozen = data.documents.some((doc) => doc.kind === "estimate");
  const reset = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await resetEstimate({ jobId });
      setNotice(`Estimate cleared — ${r.removed} line${r.removed === 1 ? "" : "s"} removed. Start fresh above.`);
      setConfirmReset(false);
      onChange();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <p className="section-title" style={{ fontSize: "1rem" }}>Changed your mind?</p>
      <p className="mt-1 text-sm muted">
        Every line above can be edited or removed — the total updates right away.
        {hasFrozen
          ? " The issued estimate copy the customer got stays frozen; issue again to freeze a new copy."
          : ""}
        {hasInvoice
          ? " This job has an invoice, so the estimate can't be wiped whole — edit lines one at a time; the issued invoice won't change."
          : " Or wipe the whole estimate and start over:"}
      </p>
      <ErrBox error={error} />
      {notice && <p className="notice" role="status">{notice}</p>}
      {!hasInvoice &&
        (confirmReset ? (
          <div className="mt-2 row-wrap">
            <p className="text-sm">Remove all {data.lineItems.length} estimate lines? This can&apos;t be undone.</p>
            <PrimaryBtn ariaLabel="Confirm reset estimate" disabled={busy} onClick={() => void reset()}>
              {busy ? "Clearing…" : "Yes, reset it"}
            </PrimaryBtn>
            <GhostBtn onClick={() => setConfirmReset(false)}>Keep my estimate</GhostBtn>
          </div>
        ) : (
          <div className="mt-2">
            <GhostBtn ariaLabel="Reset the whole estimate" onClick={() => setConfirmReset(true)}>
              Reset estimate…
            </GhostBtn>
          </div>
        ))}
    </Card>
  );
}

function FrozenDocCard({ doc }: { doc: FrozenDoc }) {
  const [open, setOpen] = useState(false);
  return (
    <Card>
      <div className="row-between">
        <p className="font-display" style={{ fontSize: "1.125rem", fontWeight: 600, margin: 0 }}>
          {doc.number} · {money(doc.totalCents)}
        </p>
        <span className="tag">Frozen copy</span>
      </div>
      <p className="text-xs muted">
        Issued by {doc.issuedByName || "the office"} ·{" "}
        {new Date(doc.createdAt).toLocaleString()} · {doc.lines.length} line
        {doc.lines.length === 1 ? "" : "s"}
      </p>
      <div className="mt-2">
        <GhostBtn ariaLabel={`${open ? "Hide" : "See"} the lines frozen on ${doc.number}`} onClick={() => setOpen((o) => !o)}>
          {open ? "Hide lines" : "See lines"}
        </GhostBtn>
      </div>
      {open && (
        <ul className="list" style={{ borderTop: "1px solid var(--border)", paddingTop: "0.5rem" }}>
          {doc.lines.map((l, i) => (
            <li key={i} className="row-between text-sm">
              <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
                {l.description}{" "}
                <span className="text-xs muted">
                  · {l.qty} × {money(l.unit_price_cents)}
                </span>
              </span>
              <strong className="money-amt">{money(Math.round(l.qty * l.unit_price_cents))}</strong>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function DraftRow({ jobId, item, role, solo, onDone }: { jobId: number; item: LineItem; role: Role; solo?: boolean; onDone: () => void }) {
  const [description, setDescription] = useState(item.description);
  const [price, setPrice] = useState(item.unitPriceCents > 0 ? (item.unitPriceCents / 100).toFixed(2) : "");
  const [qty, setQty] = useState(String(item.qty));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const approve = async () => {
    setBusy(true);
    setError(null);
    try {
      await saveLineItem({
        id: item.id,
        jobId,
        description: description.trim() || item.description,
        qty: Number(qty) || 1,
        unitPriceCents: parseDollars(price) ?? 0,
        kind: item.kind,
        status: "approved",
      });
      onDone();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const reject = async () => {
    setBusy(true);
    setError(null);
    try {
      await deleteLineItem({ lineItemId: item.id });
      onDone();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <li style={{ borderRadius: "var(--radius)", background: "var(--surface2)", padding: "0.625rem" }}>
      <p className="text-sm" style={{ fontWeight: 500, margin: 0 }}>
        {item.description}{" "}
        {role === "office" && item.unitPriceCents === 0 && <span className="tag">Needs a price</span>}{" "}
        {item.description.includes("(from photo") && <span className="tag">From photo — unverified</span>}
      </p>
      <p className="text-xs muted" style={{ textTransform: "capitalize", margin: 0 }}>
        {item.kind} ·{" "}
        {item.source === "price_book"
          ? "from the price book"
          : item.source === "history"
            ? "from your past approved work — office check"
            : item.source === "suggested"
              ? `suggested ${item.suggestedLowCents != null && item.suggestedHighCents != null ? `${money(item.suggestedLowCents)}–${money(item.suggestedHighCents)}` : "range"} (${item.priceConfidence ?? "low"} confidence) — ${solo ? "check this price" : "office check"}${item.priceBasis ? ` · ${item.priceBasis}` : ""}`
              : item.source === "voice_draft"
                ? "drafted from a field note"
                : "added by the field crew"}
        {" · "}
        {item.qty} × {role === "office" ? money(item.unitPriceCents) : "office prices it"}
        {role === "office" && item.unitPriceCents === 0 ? " · no price was stated — check this line" : ""}
      </p>
      {role === "office" ? (
        <div className="mt-2 form-stack">
          <div>
            <label className="label" htmlFor={`draft-desc-${item.id}`}>Description (fix any mistake)</label>
            <input id={`draft-desc-${item.id}`} className="input" maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
        <div className="form-row">
          <div style={{ width: "5rem" }}>
            <label className="label" htmlFor={`draft-qty-${item.id}`}>Qty</label>
            <input id={`draft-qty-${item.id}`} className="input" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
          </div>
          <div style={{ width: "7rem" }}>
            <label className="label" htmlFor={`draft-price-${item.id}`}>Price each ($)</label>
            <input id={`draft-price-${item.id}`} className="input" inputMode="decimal" placeholder="0.00" value={price} onChange={(e) => setPrice(e.target.value)} />
          </div>
          <PrimaryBtn ariaLabel={solo ? `Use this price for ${item.description}` : `Approve draft item ${item.description}`} disabled={busy} onClick={() => void approve()}>
            {solo ? "Use this price" : "Approve"}
          </PrimaryBtn>
          <GhostBtn ariaLabel={`Reject draft item ${item.description}`} disabled={busy} onClick={() => void reject()}>
            Reject
          </GhostBtn>
        </div>
        </div>
      ) : (
        <p className="text-xs muted" style={{ margin: "0.25rem 0 0" }}>Waiting for the office to review.</p>
      )}
      <ErrBox error={error} />
    </li>
  );
}

function ApprovedRow({ jobId, item, index, role, onDone }: { jobId: number; item: LineItem; index: number; role: Role; onDone: () => void }) {
  const [editing, setEditing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const del = async () => {
    setBusy(true);
    setError(null);
    try {
      await deleteLineItem({ lineItemId: item.id });
      onDone();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  if (editing) {
    return (
      <li>
        <LineItemForm
          jobId={jobId}
          role={role}
          initial={item}
          onCancel={() => setEditing(false)}
          onDone={() => {
            setEditing(false);
            onDone();
          }}
        />
      </li>
    );
  }
  return (
    <li>
      <Card className="row-between" style={{ padding: "0.625rem 0.75rem", alignItems: "flex-start" }}>
        <span aria-hidden className="item-num">{index + 1}</span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <p className="text-sm" style={{ fontWeight: 500, margin: 0 }}>{item.description}</p>
          <p className="text-xs muted" style={{ textTransform: "capitalize", margin: 0 }}>
            {item.kind}
            {item.source === "price_book" ? ` · price book v${item.priceBookVersion ?? "?"}` : item.source === "voice_draft" ? " · from voice note" : ""}
            {" · "}
            {item.qty}
            {role === "office" ? ` × ${money(item.unitPriceCents)}` : " — approved by the office"}
          </p>
        </div>
        <div className="row-wrap" style={{ flexShrink: 0, flexWrap: "nowrap" }}>
          {role === "office" && (
            <>
              <p className="font-display money-amt" style={{ fontSize: "1.125rem", fontWeight: 700, margin: 0 }}>
                {money(Math.round(item.qty * item.unitPriceCents))}
              </p>
              <GhostBtn ariaLabel={`Edit line item ${item.description}`} onClick={() => setEditing(true)}>
                Edit
              </GhostBtn>
            </>
          )}
          {role === "office" &&
            (confirmRemove ? (
              <>
                <PrimaryBtn ariaLabel={`Confirm remove line item ${item.description}`} disabled={busy} onClick={() => void del()}>
                  {busy ? "Removing…" : "Remove it"}
                </PrimaryBtn>
                <GhostBtn onClick={() => setConfirmRemove(false)}>Keep</GhostBtn>
              </>
            ) : (
              <GhostBtn ariaLabel={`Remove line item ${item.description}`} disabled={busy} onClick={() => setConfirmRemove(true)}>
                Remove
              </GhostBtn>
            ))}
        </div>
      </Card>
      <ErrBox error={error} />
    </li>
  );
}

function LineItemForm({
  jobId,
  role,
  initial,
  onDone,
  onCancel,
  title,
  helper,
  idPrefix = "li",
  requirePrice = false,
  submitLabel,
}: {
  jobId: number;
  role: Role;
  initial?: LineItem;
  onDone: () => void;
  onCancel?: () => void;
  title?: string;
  helper?: string;
  idPrefix?: string;
  requirePrice?: boolean;
  submitLabel?: string;
}) {
  const [description, setDescription] = useState(initial?.description ?? "");
  const [qty, setQty] = useState(initial ? String(initial.qty) : "1");
  const [price, setPrice] = useState(initial ? (initial.unitPriceCents / 100).toFixed(2) : "");
  const [kind, setKind] = useState<"labor" | "material" | "other">(initial?.kind ?? "labor");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <Card>
      <p className="section-title" style={{ fontSize: "1rem" }}>
        {title ?? (initial ? "Edit line item" : role === "office" ? "Add a line item by hand" : "Add an item by hand")}
      </p>
      {helper && <p className="mt-1 text-xs muted">{helper}</p>}
      {role !== "office" && !initial && (
        <p className="mt-1 text-xs muted">
          Only if talking it through missed something — hand-added items go to the office
          for review and pricing.
        </p>
      )}
      <form
        className="mt-2 form-stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (!description.trim()) {
            setError("Describe the work or material.");
            return;
          }
          if (requirePrice && (parseDollars(price) ?? 0) <= 0) {
            setError("Enter a price above $0 — an invoice needs at least one priced value.");
            return;
          }
          setBusy(true);
          setError(null);
          saveLineItem({
            id: initial?.id ?? null,
            jobId,
            description,
            qty: Number(qty) || 1,
            unitPriceCents: role === "office" ? (parseDollars(price) ?? 0) : 0,
            kind,
            status: role === "office" ? "approved" : "draft",
          })
            .then(() => {
              if (!initial) {
                setDescription("");
                setPrice("");
                setQty("1");
              }
              onDone();
            })
            .catch((err) => setError(errText(err)))
            .finally(() => setBusy(false));
        }}
      >
        <div>
          <label className="label" htmlFor={`${idPrefix}-desc-${initial?.id ?? "new"}`}>Description</label>
          <input id={`${idPrefix}-desc-${initial?.id ?? "new"}`} className="input" maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Labor — install bathroom fan (2 hrs)" />
        </div>
        <div className="grid-3">
          <div>
            <label className="label" htmlFor={`${idPrefix}-qty-${initial?.id ?? "new"}`}>Qty</label>
            <input id={`${idPrefix}-qty-${initial?.id ?? "new"}`} className="input" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
          </div>
          {role === "office" && (
            <div>
              <label className="label" htmlFor={`${idPrefix}-price-${initial?.id ?? "new"}`}>Price each ($)</label>
              <input id={`${idPrefix}-price-${initial?.id ?? "new"}`} className="input" inputMode="decimal" placeholder="0.00" value={price} onChange={(e) => setPrice(e.target.value)} />
            </div>
          )}
          <div>
            <label className="label" htmlFor={`${idPrefix}-kind-${initial?.id ?? "new"}`}>Type</label>
            <select id={`${idPrefix}-kind-${initial?.id ?? "new"}`} className="input" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
              <option value="labor">Labor</option>
              <option value="material">Material</option>
              <option value="other">Other</option>
            </select>
          </div>
        </div>
        <ErrBox error={error} />
        <div className="row-wrap">
        <PrimaryBtn submit ariaLabel={submitLabel ?? (initial ? "Save line item changes" : "Add line item")} disabled={busy}>
          {busy
            ? "Saving…"
            : (submitLabel ??
              (initial
                ? "Save item"
                : role === "office"
                  ? "Add item"
                  : "Send to office for review"))}
        </PrimaryBtn>
        {onCancel && <GhostBtn onClick={onCancel}>Cancel</GhostBtn>}
        </div>
      </form>
    </Card>
  );
}

// --- Photos -------------------------------------------------------------------

function PhotosSection({
  jobId,
  data,
  role,
  capture,
  onChange,
}: {
  jobId: number;
  data: JobDetailData;
  role: Role;
  capture: CaptureFn;
  onChange: () => void;
}) {
  const [kind, setKind] = useState<"before" | "after" | "receipt" | "site">("site");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const del = async (id: number) => {
    setError(null);
    try {
      await deletePhoto({ photoId: id });
      onChange();
    } catch (e) {
      setError(errText(e));
    }
  };

  const onFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        const { dataBase64, mimeType } = await fileToResizedBase64(file);
        await capture("photo", { jobId, photoKind: kind, caption: "", dataBase64, mimeType });
      }
      onChange();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const befores = data.photos.filter((p) => p.kind === "before");
  const afters = data.photos.filter((p) => p.kind === "after");
  const others = data.photos.filter((p) => p.kind !== "before" && p.kind !== "after");

  const grid = (list: JobDetailData["photos"]) => (
    <div className="photo-grid">
      {list.map((p) => (
        <figure key={p.id} className="photo-fig">
          <img src={p.url} alt={p.caption || `${p.kind} photo for this job`} />
          <figcaption className="photo-cap">
            {p.kind}
            {role === "office" && (
              <button type="button" aria-label={`Remove this ${p.kind} photo`} onClick={() => void del(p.id)}>
                ✕
              </button>
            )}
          </figcaption>
        </figure>
      ))}
    </div>
  );

  return (
    <Section title="Photos">
      {data.photos.length === 0 ? (
        <p className="text-sm muted">
          No photos yet. Before/after shots sell the next job — and receipt photos keep costs
          honest.
        </p>
      ) : (
        <div style={{ display: "grid", gap: "0.75rem" }}>
          {befores.length > 0 && (
            <div>
              <p className="mb-1 text-sm" style={{ fontWeight: 500, color: "var(--dim)", margin: "0 0 0.25rem" }}>Before</p>
              {grid(befores)}
            </div>
          )}
          {afters.length > 0 && (
            <div>
              <p className="mb-1 text-sm" style={{ fontWeight: 500, color: "var(--dim)", margin: "0 0 0.25rem" }}>After</p>
              {grid(afters)}
            </div>
          )}
          {others.length > 0 && grid(others)}
        </div>
      )}
      <Card>
        <div className="form-row">
          <div>
            <label className="label" htmlFor="photo-kind">Photo type</label>
            <select id="photo-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
              <option value="before">Before</option>
              <option value="after">After</option>
              <option value="receipt">Receipt</option>
              <option value="site">Job site</option>
            </select>
          </div>
          <PrimaryBtn ariaLabel="Add photos to this job" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? "Saving…" : "📷 Add photos"}
          </PrimaryBtn>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden-input"
            aria-label="Choose photo files"
            onChange={(e) => void onFiles(e.target.files)}
          />
        </div>
        <p className="mt-2 text-xs muted">
          Photos save on this phone first, then sync — no signal on site is fine. Photos are
          resized on the phone (1400px, JPEG) before they upload.
        </p>
        <ErrBox error={error} />
      </Card>
    </Section>
  );
}

// --- Field voice notes ----------------------------------------------------------

function VoiceSection({
  jobId,
  data,
  memberName,
  capture,
  onChange,
}: {
  jobId: number;
  data: JobDetailData;
  memberName: string;
  capture: CaptureFn;
  onChange: () => void;
}) {
  const [text, setText] = useState("");
  const textRef = useRef("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const transcript = textRef.current.trim();
    if (!transcript) {
      setError("Talk or type the note first.");
      return;
    }
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setNote(null);
    await capture("voice_note", { jobId, transcript, memberName, draftItems: false });
    setText("");
    textRef.current = "";
    setNote(
      "✓ Update saved. It does not change the estimate — extra work goes through Describe the job in the Estimate section.",
    );
    busyRef.current = false;
    setBusy(false);
    onChange();
  };

  return (
    <Section title="Job updates">
      <Card>
        <label className="label" htmlFor="voice-note">
          Job update — what happened on site? This does not change the estimate.
        </label>
        <textarea
          id="voice-note"
          className="input"
          rows={3}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            textRef.current = e.target.value;
          }}
          placeholder="Example only — not saved: Arrived 9am, replaced the fan, customer asked about the porch light next visit."
        />
        <div className="mt-2 row-wrap">
          <MicButton
            label="field note"
            onAppend={(chunk) => {
              textRef.current = appendDictated(textRef.current, chunk);
              setText(textRef.current);
            }}
            onStop={({ manual }) => {
              // Tapping stop saves the note — no second tap to find.
              // Empty box saves nothing.
              if (manual && textRef.current.trim()) void save();
            }}
          />
          <PrimaryBtn ariaLabel="Save job update" disabled={busy} onClick={() => void save()}>
            {busy ? "Saving…" : "Save update"}
          </PrimaryBtn>
        </div>
        {note && <p className="notice" role="status">{note}</p>}
        <ErrBox error={error} />
      </Card>
      {data.voiceNotes.length > 0 && (
        <ul className="list">
          {data.voiceNotes.map((n) => (
            <li key={n.id}>
              <Card style={{ padding: "0.5rem 0.75rem" }}>
                <p className="text-sm" style={{ margin: 0 }}>{n.transcript}</p>
                <p className="mt-1 text-xs muted" style={{ margin: "0.125rem 0 0" }}>
                  {n.memberName ? `${n.memberName} · ` : ""}
                  {new Date(n.createdAt).toLocaleString()}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// --- Costs ----------------------------------------------------------------------

function CostsSection({
  jobId,
  data,
  role,
  capture,
  onChange,
}: {
  jobId: number;
  data: JobDetailData;
  role: Role;
  capture: CaptureFn;
  onChange: () => void;
}) {
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [kind, setKind] = useState<"material" | "labor" | "other">("material");
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const del = async (id: number) => {
    setDeletingId(id);
    setError(null);
    try {
      await deleteCost({ costId: id });
      onChange();
    } catch (e) {
      setError(errText(e));
    } finally {
      setDeletingId(null);
    }
  };

  const add = async () => {
    const cents = parseDollars(amount);
    if (!description.trim()) {
      setError("Describe the cost — e.g. “Fan unit, Home Depot”.");
      return;
    }
    if (cents == null) {
      setError("Enter the amount it cost.");
      return;
    }
    setError(null);
    await capture("cost", { jobId, description: description.trim(), amountCents: cents, kind });
    setDescription("");
    setAmount("");
    setNote(
      role === "office"
        ? "Saved — it syncs to the shared books and counts against this job's profit."
        : "Saved — it syncs to the office books.",
    );
    onChange();
  };

  return (
    <Section title="Costs">
      {data.costs.length === 0 ? (
        <p className="text-sm muted">
          {role === "office"
            ? "No costs logged. Receipts and labor you pay out go here so profit stays honest."
            : "No costs logged yet. Log receipts and materials here and the office books pick them up."}
        </p>
      ) : (
        <ul className="list">
          {data.costs.map((c) => (
            <li key={c.id}>
              <Card className="row-between-center" style={{ padding: "0.5rem 0.75rem" }}>
                <p className="text-sm" style={{ margin: 0, flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
                  {c.description}{" "}
                  <span className="text-xs muted" style={{ textTransform: "capitalize" }}>· {c.kind}</span>
                </p>
                <div className="row-wrap" style={{ flexShrink: 0, flexWrap: "nowrap" }}>
                  {role === "office" && (
                    <p className="font-display money-amt" style={{ fontSize: "1.125rem", fontWeight: 700, margin: 0 }}>{money(c.amountCents)}</p>
                  )}
                  {role === "office" && (
                    <GhostBtn ariaLabel={`Remove cost ${c.description}`} disabled={deletingId === c.id} onClick={() => void del(c.id)}>
                      ✕
                    </GhostBtn>
                  )}
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <Card>
        <p className="section-title" style={{ fontSize: "1rem" }}>Log a cost</p>
        <div className="mt-2 form-stack">
          <div>
            <label className="label" htmlFor="cost-desc">What was it?</label>
            <input id="cost-desc" className="input" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Fan unit, screws, gas…" />
          </div>
          <div className="grid-2-cols">
            <div>
              <label className="label" htmlFor="cost-amt">Amount ($)</label>
              <input id="cost-amt" className="input" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="cost-kind">Type</label>
              <select id="cost-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                <option value="material">Material</option>
                <option value="labor">Labor</option>
                <option value="other">Other</option>
              </select>
            </div>
          </div>
          <PrimaryBtn ariaLabel="Log cost" onClick={() => void add()}>
            Log cost
          </PrimaryBtn>
        </div>
        {note && <p className="notice" role="status">{note}</p>}
        <ErrBox error={error} />
      </Card>
    </Section>
  );
}

// --- Invoices, payments & refunds -------------------------------------------------

function InvoiceSection({ jobId, data, solo, onChange }: { jobId: number; data: JobDetailData; solo?: boolean; onChange: () => void }) {
  const [dueDate, setDueDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const drafts = data.lineItems.filter((i) => i.status === "draft");
  const approved = data.lineItems.filter((i) => i.status === "approved");
  const approvedUnpriced = approved.filter((i) => i.unitPriceCents <= 0);
  const ready = data.totals.quoteCents > 0;
  // Plain reason when there is nothing to invoice yet (Chris,
  // Dec 26, 2026: a disabled $0 button read as "locked until my
  // subscription ends"). Billing never gates this — only a priced,
  // approved item does — so say which one is missing and put the
  // fix right here instead of a dead end.
  const notReadyWhy =
    drafts.length > 0
      ? `${drafts.length} draft item${drafts.length === 1 ? " is" : "s are"} waiting in the Estimate section — set the price and tap Approve there, or add a priced value right here. Drafts don't count toward an invoice.`
      : approvedUnpriced.length > 0
        ? "The approved items on this job are priced at $0 — edit a price in the Estimate section, or add a priced value right here."
        : "No priced items on this job yet — add the first value right here, or build the estimate above.";

  const create = async () => {
    if (!ready) {
      setError(`Nothing to invoice yet. ${notReadyWhy}`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await createInvoice({ jobId, dueDate: dueDate || null });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      onChange();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (invoiceId: number, status: "sent" | "overdue") => {
    setError(null);
    try {
      await updateInvoiceStatus({ invoiceId, status });
      onChange();
    } catch (e) {
      setError(errText(e));
    }
  };

  return (
    <Section title={solo ? "Invoice & payment" : "Invoices & payments"}>
      <ErrBox error={error} />
      {data.invoices.length === 0 ? (
        <>
          <Card>
            <p className="text-sm muted">
              No invoice yet. An invoice is built from this job&apos;s approved, priced items
              ({money(data.totals.quoteCents)} right now) — add values right here or in the
              Estimate section above; they&apos;re the same items either way. Creating the
              invoice issues it — lines frozen, counted as owed right away — then mark it
              overdue if it goes past due.
            </p>
            <p className="mt-1 text-sm">
              Your free trial, subscription or free plan doesn&apos;t block invoicing — it
              works on every plan, no need to wait for billing.
            </p>
            {!ready && (
              <p className="mt-1 text-sm" role="status">
                <strong>Not ready to invoice yet:</strong> {notReadyWhy}
              </p>
            )}
            {drafts.length > 0 && (
              <div className="mt-2">
                <GhostBtn
                  ariaLabel="Jump to the Estimate section to approve draft items"
                  onClick={() =>
                    document
                      .getElementById("jobsec-estimate")
                      ?.scrollIntoView({ behavior: "smooth", block: "start" })
                  }
                >
                  ↑ Approve draft items in Estimate
                </GhostBtn>
              </div>
            )}
            <div className="mt-2 form-row">
              <div>
                <label className="label" htmlFor="inv-due">Due date (optional)</label>
                <input id="inv-due" type="date" className="input" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </div>
              <PrimaryBtn ariaLabel="Create invoice from approved line items" disabled={busy} onClick={() => void create()}>
                {busy
                  ? "Creating…"
                  : ready
                    ? `Create invoice (${money(data.totals.quoteCents)})`
                    : "Create invoice"}
              </PrimaryBtn>
            </div>
          </Card>
          <LineItemForm
            jobId={jobId}
            role="office"
            idPrefix="inv-li"
            requirePrice
            title="Add invoice values"
            helper="Type the work and its price, tap Add value — it counts toward the invoice total above straight away (and shows in the Estimate section too). Add as many lines as you need, then tap Create invoice."
            submitLabel="Add value"
            onDone={onChange}
          />
        </>
      ) : (
        <ul className="list">
          {data.invoices.map((inv) => {
            const balance = inv.totalCents - inv.paidCents;
            // Legacy rows created before the Phase 0 fix could be "draft"
            // with an issued date; an issued invoice is never a draft.
            const displayStatus = inv.status === "draft" && inv.issuedDate ? "sent" : inv.status;
            const frozen = data.documents.find((doc) => doc.kind === "invoice" && doc.invoiceId === inv.id);
            return (
              <li key={inv.id}>
                <Card>
                  <div className="row-between">
                    <div>
                      <p className="font-display" style={{ fontSize: "1.25rem", fontWeight: 600, margin: 0 }}>
                        {inv.number} · {money(inv.totalCents)}
                      </p>
                      <p className="text-sm muted" style={{ margin: "0.125rem 0 0" }}>
                        Paid {money(inv.paidCents)} · Balance{" "}
                        <strong className="money-amt">{money(balance)}</strong>
                        {inv.issuedDate && displayStatus !== "draft" ? ` · Issued ${inv.issuedDate}` : ""}
                        {inv.dueDate ? ` · Due ${inv.dueDate}` : ""}
                      </p>
                    </div>
                    <span className="tag" style={{  }}>{displayStatus}</span>
                  </div>
                  {frozen && (
                    <div className="mt-2">
                      <FrozenDocCard doc={frozen} />
                    </div>
                  )}
                  {inv.payments.length > 0 && (
                    <ul className="mt-2 list" style={{ marginTop: "0.5rem" }}>
                      {inv.payments.map((p) =>
                        p.kind === "refund" ? (
                          <li key={p.id} className="text-sm" style={{ color: "var(--red)" }}>
                            Refund {money(Math.abs(p.amountCents))} · {p.method} · {p.paidDate}
                          </li>
                        ) : (
                          <li key={p.id} className="text-sm muted">
                            {money(p.amountCents)} · {p.method} · {p.paidDate}
                          </li>
                        ),
                      )}
                    </ul>
                  )}
                  {inv.status !== "paid" && (
                    <div className="mt-2 row-wrap">
                      {inv.status !== "sent" && (
                        <GhostBtn ariaLabel={`Mark invoice ${inv.number} as sent`} onClick={() => void setStatus(inv.id, "sent")}>
                          Mark sent
                        </GhostBtn>
                      )}
                      {inv.status !== "overdue" && (
                        <GhostBtn ariaLabel={`Mark invoice ${inv.number} overdue`} onClick={() => void setStatus(inv.id, "overdue")}>
                          Mark overdue
                        </GhostBtn>
                      )}
                    </div>
                  )}
                  {balance > 0 && <PaymentForm invoiceId={inv.id} balance={balance} onDone={onChange} />}
                  {inv.paidCents > 0 && (
                    <RefundForm invoiceId={inv.id} invoiceNumber={inv.number} paidCents={inv.paidCents} onDone={onChange} />
                  )}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      {data.invoices.length > 0 && (
        <p className="mt-2 text-xs muted">
          An issued invoice is frozen — adding or editing estimate items won&apos;t change
          it. Record payments and refunds on the invoice above. Extra work after invoicing
          goes on a new job so its invoice stays separate and clean.
        </p>
      )}
    </Section>
  );
}

function PaymentForm({ invoiceId, balance, onDone }: { invoiceId: number; balance: number; onDone: () => void }) {
  const [amount, setAmount] = useState((balance / 100).toFixed(2));
  const [method, setMethod] = useState("cash");
  const [paidDate, setPaidDate] = useState(todayStr());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="mt-3"
      style={{ borderTop: "1px solid var(--border)", paddingTop: "0.75rem" }}
      onSubmit={(e) => {
        e.preventDefault();
        const cents = parseDollars(amount);
        if (cents == null || cents <= 0) {
          setError("Enter the amount they paid.");
          return;
        }
        setBusy(true);
        setError(null);
        recordPayment({ invoiceId, amountCents: cents, method, paidDate })
          .then(onDone)
          .catch((err) => setError(errText(err)))
          .finally(() => setBusy(false));
      }}
    >
      <p className="section-title" style={{ fontSize: "1rem" }}>Record a payment</p>
      <div className="mt-2 grid-3">
        <div>
          <label className="label" htmlFor={`pay-amt-${invoiceId}`}>Amount ($)</label>
          <input id={`pay-amt-${invoiceId}`} className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor={`pay-method-${invoiceId}`}>How</label>
          <select id={`pay-method-${invoiceId}`} className="input" value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="cash">Cash</option>
            <option value="check">Check</option>
            <option value="card">Card</option>
            <option value="venmo">Venmo</option>
            <option value="zelle">Zelle</option>
            <option value="other">Other</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor={`pay-date-${invoiceId}`}>Date</label>
          <input id={`pay-date-${invoiceId}`} type="date" className="input" value={paidDate} onChange={(e) => setPaidDate(e.target.value)} />
        </div>
      </div>
      <ErrBox error={error} />
      <div className="mt-2">
        <PrimaryBtn submit ariaLabel="Save payment" disabled={busy}>
          {busy ? "Saving…" : "Save payment"}
        </PrimaryBtn>
      </div>
      <p className="mt-1 text-xs muted">
        Record cash, check, or card payments you took in person.
      </p>
    </form>
  );
}

function RefundForm({ invoiceId, invoiceNumber, paidCents, onDone }: { invoiceId: number; invoiceNumber: string; paidCents: number; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState((paidCents / 100).toFixed(2));
  const [method, setMethod] = useState("cash");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) {
    return (
      <div className="mt-3" style={{ borderTop: "1px solid var(--border)", paddingTop: "0.75rem" }}>
        <GhostBtn ariaLabel={`Refund money on invoice ${invoiceNumber}`} onClick={() => setOpen(true)}>
          Refund
        </GhostBtn>
        <p className="mt-1 text-xs muted">
          Giving money back? A refund is written into the books as its own line — the original
          payment stays on record.
        </p>
      </div>
    );
  }
  return (
    <form
      className="mt-3"
      style={{ borderTop: "1px solid var(--border)", paddingTop: "0.75rem" }}
      onSubmit={(e) => {
        e.preventDefault();
        const cents = parseDollars(amount);
        if (cents == null || cents <= 0) {
          setError("Enter the amount you're giving back.");
          return;
        }
        if (cents > paidCents) {
          setError(`Only ${money(paidCents)} has been paid on this invoice.`);
          return;
        }
        setBusy(true);
        setError(null);
        recordRefund({ invoiceId, amountCents: cents, method, note })
          .then(() => {
            setOpen(false);
            onDone();
          })
          .catch((err) => setError(errText(err)))
          .finally(() => setBusy(false));
      }}
    >
      <p className="section-title" style={{ fontSize: "1rem" }}>Refund on {invoiceNumber}</p>
      <div className="mt-2 grid-2">
        <div>
          <label className="label" htmlFor={`ref-amt-${invoiceId}`}>Amount ($)</label>
          <input id={`ref-amt-${invoiceId}`} className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor={`ref-method-${invoiceId}`}>How</label>
          <select id={`ref-method-${invoiceId}`} className="input" value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="cash">Cash</option>
            <option value="check">Check</option>
            <option value="card">Card</option>
            <option value="venmo">Venmo</option>
            <option value="zelle">Zelle</option>
            <option value="other">Other</option>
          </select>
        </div>
      </div>
      <div className="mt-2">
        <label className="label" htmlFor={`ref-note-${invoiceId}`}>Why (optional)</label>
        <input id={`ref-note-${invoiceId}`} className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Customer supplied their own materials" />
      </div>
      <ErrBox error={error} />
      <div className="mt-2 row-wrap">
        <PrimaryBtn submit ariaLabel="Save refund" disabled={busy}>
          {busy ? "Saving…" : "Save refund"}
        </PrimaryBtn>
        <GhostBtn onClick={() => setOpen(false)}>Cancel</GhostBtn>
      </div>
    </form>
  );
}

// --- Client texts -------------------------------------------------------------------

function ClientTextsSection({ jobId, data, onChange }: { jobId: number; data: JobDetailData; onChange: () => void }) {
  const [custom, setCustom] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const draft = async (kind: "estimate" | "en_route" | "milestone" | "payment" | "custom", message: string) => {
    setBusy(true);
    setError(null);
    try {
      await draftClientUpdate({ jobId, kind, message });
      setCustom("");
      onChange();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const send = async (id: number) => {
    setError(null);
    try {
      const r = await sendClientUpdate({ updateId: id });
      setNotice(r.note);
      onChange();
    } catch (e) {
      setError(errText(e));
    }
  };

  const markSent = async (id: number) => {
    setError(null);
    try {
      await markUpdateSent({ updateId: id });
      onChange();
    } catch (e) {
      setError(errText(e));
    }
  };

  const del = async (id: number) => {
    setError(null);
    try {
      await deleteClientUpdate({ updateId: id });
      onChange();
    } catch (e) {
      setError(errText(e));
    }
  };

  const phone = data.job.customerPhone.replace(/[^0-9+]/g, "");

  const templates: { kind: "estimate" | "en_route" | "milestone" | "payment"; label: string }[] = [
    { kind: "estimate", label: "Estimate ready" },
    { kind: "en_route", label: "On our way" },
    { kind: "milestone", label: "Progress update" },
    { kind: "payment", label: "Payment reminder" },
  ];

  return (
    <Section title="Text the customer">
      <p className="text-sm muted">
        Tap a template to draft the text. No texting service is connected yet, so drafts are
        yours to send: copy one, or open it straight in your Messages app.
      </p>
      <div className="mt-2 row-wrap">
        {templates.map((t) => (
          <GhostBtn key={t.kind} ariaLabel={`Draft a ${t.label} text`} disabled={busy} onClick={() => void draft(t.kind, "")}>
            {t.label}
          </GhostBtn>
        ))}
      </div>
      <div className="mt-2">
        <label className="label" htmlFor="custom-text">Or write your own</label>
        <textarea id="custom-text" className="input" rows={2} maxLength={1000} value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Type the exact text you want to send…" />
        <div className="mt-2">
          <PrimaryBtn
            ariaLabel="Save custom text draft"
            disabled={busy}
            onClick={() => {
              if (!custom.trim()) {
                setError("Write the text first — or tap a template above to draft one.");
                return;
              }
              setError(null);
              void draft("custom", custom);
            }}
          >
            Save draft
          </PrimaryBtn>
        </div>
      </div>
      {notice && <p className="notice" role="status">{notice}</p>}
      <ErrBox error={error} />
      {data.updates.length > 0 && (
        <ul className="list">
          {data.updates.map((u) => (
            <li key={u.id}>
              <Card>
                <p className="text-sm" style={{ margin: 0 }}>{u.message}</p>
                <p className="mt-1 text-xs muted" style={{ margin: "0.125rem 0 0" }}>
                  {u.kind.replace("_", " ")} · {u.status} · {new Date(u.createdAt).toLocaleString()}
                </p>
                <div className="mt-2 row-wrap">
                  <GhostBtn
                    ariaLabel="Copy this text"
                    onClick={() => {
                      void navigator.clipboard?.writeText(u.message).catch(() => undefined);
                      setCopiedId(u.id);
                    }}
                  >
                    {copiedId === u.id ? "Copied ✓" : "Copy"}
                  </GhostBtn>
                  {phone && (
                    <a href={`sms:${phone}?&body=${encodeURIComponent(u.message)}`} aria-label="Open this text in your Messages app" className="sms-link">
                      Open in Messages
                    </a>
                  )}
                  {u.status === "draft" && (
                    <>
                      <GhostBtn ariaLabel="Try sending through a connected texting service" onClick={() => void send(u.id)}>
                        Send
                      </GhostBtn>
                      <GhostBtn ariaLabel="Mark this text as sent" onClick={() => void markSent(u.id)}>
                        Mark sent
                      </GhostBtn>
                    </>
                  )}
                  <GhostBtn ariaLabel="Delete this text draft" onClick={() => void del(u.id)}>
                    Delete
                  </GhostBtn>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// --- History --------------------------------------------------------------------------

const EVENT_LABEL: Record<string, string> = {
  created: "Job created",
  edited: "Details edited",
  stage_changed: "Stage changed",
  item_added: "Estimate item added",
  item_edited: "Estimate item edited",
  item_approved: "Draft item approved",
  item_rejected: "Draft item rejected",
  item_removed: "Estimate item removed",
  cost_added: "Cost logged",
  cost_removed: "Cost removed",
  note_added: "Field note added",
  photo_added: "Photo added",
  estimate_issued: "Estimate issued",
  invoice_issued: "Invoice created",
  invoice_sent: "Invoice sent",
  invoice_status: "Invoice status changed",
  payment_recorded: "Payment recorded",
  refund_recorded: "Refund recorded",
  text_drafted: "Customer text drafted",
  text_sent: "Customer text sent",
  archived: "Job archived",
  restored: "Job restored",
  advisor_alert_answered: "Advisor alert answered",
};

function HistorySection({ data }: { data: JobDetailData }) {
  return (
    <Section title="History — what happened on this job">
      {data.events.length === 0 ? (
        <p className="text-sm muted">
          Nothing recorded yet. Creating, editing, stage changes, approvals, invoices,
          payments and refunds all land here with who did them and when.
        </p>
      ) : (
        <ul className="divided">
          {data.events.map((e) => (
            <li key={e.id}>
              <p className="text-sm" style={{ margin: 0 }}>
                <strong>{EVENT_LABEL[e.type] ?? e.type.replace(/_/g, " ")}</strong>
                {e.detail && e.detail !== EVENT_LABEL[e.type] ? (
                  <span className="muted"> — {e.detail}</span>
                ) : null}
              </p>
              <p className="text-xs muted" style={{ margin: 0 }}>
                {e.actorName} · {new Date(e.createdAt).toLocaleString()}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

// --- Edit job details -------------------------------------------------------------------

function EditJobSection({ data, onChange }: { data: JobDetailData; onChange: () => void }) {
  const customers = useLoad(() => listCustomers());
  const [open, setOpen] = useState(false);
  const [customerId, setCustomerId] = useState(data.job.customerId);
  const [title, setTitle] = useState(data.job.title);
  const [description, setDescription] = useState(data.job.description);
  const [address, setAddress] = useState(data.job.address);
  const [scheduledDate, setScheduledDate] = useState(data.job.scheduledDate ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) {
    return (
      <Section title="Job details & schedule">
        <GhostBtn onClick={() => setOpen(true)}>Edit job details</GhostBtn>
      </Section>
    );
  }
  return (
    <Section title="Job details & schedule">
      <Card>
        <form
          className="form-stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim()) {
              setError("The job needs a title.");
              return;
            }
            setBusy(true);
            setError(null);
            saveJob({ id: data.job.id, customerId, title, description, address, scheduledDate: scheduledDate || null })
              .then((r) => {
                if (!r.ok) throw new Error(r.error ?? "Couldn't save this job.");
                setOpen(false);
                onChange();
              })
              .catch((err) => setError(errText(err)))
              .finally(() => setBusy(false));
          }}
        >
          <div>
            <label className="label" htmlFor="edit-job-customer">Customer</label>
            <select id="edit-job-customer" className="input" value={customerId} onChange={(e) => setCustomerId(Number(e.target.value))}>
              {(customers.data?.customers ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="edit-job-title">Title</label>
            <input id="edit-job-title" className="input" maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="edit-job-desc">What needs doing</label>
            <textarea id="edit-job-desc" className="input" rows={2} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="grid-2">
            <div>
              <label className="label" htmlFor="edit-job-address">Job address</label>
              <input id="edit-job-address" className="input" maxLength={300} value={address} onChange={(e) => setAddress(e.target.value)} />
            </div>
            {data.features.scheduling && (
            <div>
              <label className="label" htmlFor="edit-job-date">Scheduled date</label>
              <input id="edit-job-date" type="date" className="input" value={scheduledDate} onChange={(e) => setScheduledDate(e.target.value)} />
            </div>
            )}
          </div>
          <ErrBox error={error} />
          <div className="row-wrap">
            <PrimaryBtn submit ariaLabel="Save job details" disabled={busy}>
              {busy ? "Saving…" : "Save details"}
            </PrimaryBtn>
            <GhostBtn onClick={() => setOpen(false)}>Cancel</GhostBtn>
          </div>
        </form>
      </Card>
    </Section>
  );
}

// --- Archive / delete ---------------------------------------------------------------------

function JobSettingsSection({ jobId, data, onDeleted, onChange }: { jobId: number; data: JobDetailData; onDeleted: () => void; onChange: () => void }) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const j = data.job;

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

  return (
    <Section title="Archive or delete">
      <ErrBox error={error} />
      <Card>
        {j.archived ? (
          <>
            <p className="text-sm">
              This job is archived. It&apos;s out of the working lists, but its invoices, payments
              and history are all still here.
            </p>
            <div className="mt-2">
              <PrimaryBtn ariaLabel="Bring this job back from the archive" disabled={busy} onClick={() => void run(() => restoreJob({ jobId }), onChange)}>
                Bring it back
              </PrimaryBtn>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm">
              Done with this job but want the records? Archive it — it leaves the working
              lists and nothing is deleted.
            </p>
            <div className="mt-2">
              <GhostBtn ariaLabel="Archive this job" disabled={busy} onClick={() => void run(() => archiveJob({ jobId }), onChange)}>
                Archive this job
              </GhostBtn>
            </div>
          </>
        )}
        <div className="mt-3" style={{ borderTop: "1px solid var(--border)", paddingTop: "0.75rem" }}>
          {j.hasMoney ? (
            <p className="text-sm muted">
              This job has invoices or payments, so it can&apos;t be deleted — deleting would
              erase the money trail. Cancel it (from the stage buttons at the top) or archive
              it instead.
            </p>
          ) : confirmDelete ? (
            <div className="row-wrap">
              <p className="text-sm">Delete this job and everything on it? This can&apos;t be undone.</p>
              <PrimaryBtn ariaLabel="Confirm delete job" disabled={busy} onClick={() => void run(() => deleteJob({ jobId }), onDeleted)}>
                Yes, delete it
              </PrimaryBtn>
              <GhostBtn onClick={() => setConfirmDelete(false)}>Keep it</GhostBtn>
            </div>
          ) : (
            <>
              <p className="text-sm muted">
                No invoices or payments on this job, so it can be deleted for good — meant
                for empty test jobs.
              </p>
              <div className="mt-2">
                <GhostBtn onClick={() => setConfirmDelete(true)}>Delete this job</GhostBtn>
              </div>
            </>
          )}
        </div>
      </Card>
    </Section>
  );
}

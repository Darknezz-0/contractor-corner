"use client";

// Platform Admin shell (Rob, Dec 18, 2026): its own categorized area,
// distinct from the business app — tabs, search + pagination (build
// for scale), obvious exit back to the app. Server-gated to the
// admin email allowlist; everyone else gets a plain refusal.

import { useEffect, useState } from "react";
import Link from "next/link";
import { adminGrantFreeTime, adminLoginHelp, adminRefundSubscription, getActivationFunnel, getAdminOverview, getAdminTickets, getSystemLogs, updateAdminTicket } from "@/lib/actions/admin";
import { buildFunnel } from "@/lib/funnel";
import { SYSTEM_EVENT_TYPES } from "@/lib/system-log-core";
import { Card, ErrBox, PrimaryBtn, Section } from "@/components/ui";
import { errText } from "@/lib/helpers";
import { HeadingIcon } from "@/components/heading-icon";

type Overview = Awaited<ReturnType<typeof getAdminOverview>>;
const TABS = ["Dashboard", "Businesses", "Billing / Trials", "Support", "Login Help", "System Logs", "Audit Log"] as const;

export function AdminView() {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Dashboard");
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState("");
  const [planFilter, setPlanFilter] = useState<"all" | "subscribed" | "trial" | "free">("all");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [helpError, setHelpError] = useState<string | null>(null);
  const [tickets, setTickets] = useState<Awaited<ReturnType<typeof getAdminTickets>> | null>(null);
  const [ticketStatus, setTicketStatus] = useState("open");
  const [logs, setLogs] = useState<Awaited<ReturnType<typeof getSystemLogs>> | null>(null);
  const [logPage, setLogPage] = useState(0);
  const [logSearch, setLogSearch] = useState("");
  const [logType, setLogType] = useState("all");
  const [funnel, setFunnel] = useState<Awaited<ReturnType<typeof getActivationFunnel>> | null>(null);
  useEffect(() => {
    if (tab !== "Dashboard" || funnel) return;
    let live = true;
    getActivationFunnel().then((d) => { if (live) setFunnel(d); }).catch(() => undefined);
    return () => { live = false; };
  }, [tab, funnel]);
  useEffect(() => {
    if (tab !== "System Logs") return;
    let live = true;
    const t = setTimeout(() => {
      getSystemLogs(logPage, logSearch, logType).then((d) => { if (live) setLogs(d); }).catch(() => undefined);
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [tab, logPage, logSearch, logType]);
  useEffect(() => {
    if (tab !== "Support") return;
    let live = true;
    getAdminTickets(0, "", ticketStatus).then((d) => { if (live) setTickets(d); }).catch(() => undefined);
    return () => { live = false; };
  }, [tab, ticketStatus]);

  useEffect(() => {
    let live = true;
    getAdminOverview(page, search)
      .then((d) => { if (live) { setData(d); setError(null); } })
      .catch((e) => { if (live) setError(errText(e)); });
    return () => { live = false; };
  }, [page, search]);

  const help = async (kind: "password_reset" | "resend_confirmation") => {
    if (!email.trim()) return;
    setBusy(true); setNote(null); setHelpError(null);
    try {
      const r = await adminLoginHelp({ email: email.trim(), kind });
      setNote(kind === "password_reset"
        ? `Password reset email sent to ${r.email}.`
        : `Confirmation email resent to ${r.email}.`);
    } catch (e) { setHelpError(errText(e)); } finally { setBusy(false); }
  };

  if (error) {
    return (
      <Section title="Platform Admin">
        <Card><p className="text-sm" style={{ margin: 0 }}>This area is for platform admins only.</p></Card>
      </Section>
    );
  }
  if (!data) return <p className="text-sm muted">Loading admin…</p>;
  const t = data.totals;
  const pages = Math.max(1, Math.ceil(data.filteredTotal / data.pageSize));

  const businessCard = (b: Overview["businesses"][number], showGrant = false) => (
    <Card key={b.id}>
      <p className="text-sm" style={{ margin: 0 }}>
        <strong>{b.businessName || "(unnamed)"}</strong> #{b.id}
        {b.trade ? ` · ${b.trade}` : ""}{b.size ? ` · ${b.size}` : ""}
      </p>
      <p className="mt-1 text-xs muted">
        Owner {b.ownerName || "—"} · {b.memberCount} members ({b.officeCount} office,{" "}
        {b.fieldCount} field) · {b.jobsTotal} jobs ({b.jobsThisMonth} this month) ·{" "}
        {b.subscriptionStatus === "active"
          ? "subscribed"
          : b.subscriptionStatus === "past_due"
            ? "payment failed (past due)"
            : b.subscriptionStatus
              ? b.subscriptionStatus
              : b.inTrial ? `free trial until ${b.trialEndsAt?.slice(0, 10)}` : "free plan"}
        {b.createdAt ? ` · joined ${b.createdAt.slice(0, 10)}` : ""}
      </p>
      {showGrant && b.subscriptionStatus !== "active" && (
        <div className="mt-2 row-wrap" style={{ gap: "0.5rem", alignItems: "center" }}>
          <span className="text-xs muted">Give free time:</span>
          {[30, 60, 90].map((days) => (
            <button key={days} type="button" className="btn-ghost"
              style={{ padding: "0.5rem 0.9rem", borderRadius: 8 }}
              onClick={() => {
                if (!window.confirm(`Give ${b.businessName || "this business"} ${days} more free days?`)) return;
                void adminGrantFreeTime({ workspaceId: b.id, days: days as 30 | 60 | 90 })
                  .then((r) => {
                    window.alert(`Done — free trial now runs until ${r.trialEndsAt.slice(0, 10)}.`);
                    return getAdminOverview(page, search);
                  })
                  .then(setData)
                  .catch((e) => window.alert(errText(e)));
              }}>
              +{days} days
            </button>
          ))}
        </div>
      )}
    </Card>
  );

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
        <div>
          <h1 className="page-title" style={{ marginTop: "1rem" }}>
            <HeadingIcon icon="shield" />Platform Admin
          </h1>
          <p className="page-subtitle">
            FieldNDesk operations · signed in as {data.adminEmail}
          </p>
        </div>
        <Link href="/jobs" className="btn-ghost" style={{ padding: "0.7rem 1rem", borderRadius: 10, textDecoration: "none" }}>
          ← Back to my business
        </Link>
      </div>

      <div className="row-wrap" style={{ marginTop: "1rem", gap: "0.5rem" }} role="tablist" aria-label="Admin sections">
        {TABS.map((name) => (
          <button
            key={name} type="button" role="tab" aria-selected={tab === name}
            onClick={() => setTab(name)}
            style={{
              padding: "0.65rem 1rem", borderRadius: 999, cursor: "pointer",
              border: tab === name ? "2px solid var(--accent)" : "1px solid var(--border)",
              background: tab === name ? "var(--surface2)" : "var(--surface)",
              color: "var(--text)", fontWeight: tab === name ? 700 : 500,
            }}
          >
            {name}
          </button>
        ))}
      </div>

      {tab === "Dashboard" && (
        <Section title="Platform totals">
          <Card>
            <p className="text-sm" style={{ margin: 0, lineHeight: 1.7 }}>
              <strong>{t.businesses}</strong> businesses · <strong>{t.members}</strong> members
              ({t.office} office, {t.field} field)<br />
              <strong>{t.jobs}</strong> jobs total ({t.jobsThisMonth} this month)<br />
              <strong>{t.inTrial}</strong> in free trial · <strong>{t.subscribed}</strong> subscribed
            </p>
            {t.trialEndingSoon > 0 && (
              <p className="mt-2 text-sm" role="alert">
                ⚠ {t.trialEndingSoon} trial{t.trialEndingSoon === 1 ? "" : "s"} ending within 3 days
              </p>
            )}
          </Card>
          <Card>
            <p className="section-title" style={{ margin: 0 }}>Activation funnel</p><p className="stat-note">All-time, aggregate</p>
            {!funnel && <p className="mt-1 text-sm muted">Loading funnel…</p>}
            {funnel && buildFunnel(funnel.counts).map((s) => (
              <div key={s.key} className="funnel-row">
                <span className="funnel-label">{s.label}</span>
                <span className="funnel-value">
                  <strong className="funnel-count">{s.count}</strong>
                  {(s.fromPreviousPct != null || (s.key !== "signups" && s.fromSignupsPct != null)) && (
                    <span className="funnel-pct">
                      {s.fromPreviousPct != null && <>{s.fromPreviousPct}% of previous</>}
                      {s.key !== "signups" && s.fromSignupsPct != null && <>{s.fromPreviousPct != null ? " · " : ""}{s.fromSignupsPct}% of signups</>}
                    </span>
                  )}
                </span>
              </div>
            ))}
            {funnel && (
              <p className="mt-2 text-xs muted">
                {funnel.issuedEstimates} estimate{funnel.issuedEstimates === 1 ? "" : "s"} issued to customers.
                Signups include crew members who joined an existing business, so step percentages are a guide, not a strict cohort.
                {funnel.distinctTruncated && " Job/estimate business counts hit the scan cap and may undercount."}
                {funnel.events.signup != null && (
                  <> Since event logging began: {funnel.events.signup} signups, {funnel.events.businessCreated ?? 0} businesses created,{" "}
                  {funnel.events.trialStarted ?? 0} trials started, {funnel.events.checkoutAttempt ?? 0} checkout attempts,{" "}
                  {funnel.events.subscriptionEvent ?? 0} subscription events.</>
                )}
              </p>
            )}
          </Card>
          <Card>
            <p className="text-sm" style={{ margin: 0, fontWeight: 600 }}>Recent signups</p>
            {data.businesses.slice(0, 5).map((b) => (
              <p key={b.id} className="mt-1 text-xs muted">
                {b.businessName || "(unnamed)"} · joined {b.createdAt?.slice(0, 10) ?? "—"} ·{" "}
                {b.subscriptionStatus === "active" ? "subscribed" : b.inTrial ? "in trial" : "free"}
              </p>
            ))}
          </Card>
        </Section>
      )}

      {(tab === "Businesses" || tab === "Billing / Trials") && (
        <Section title={tab}>
          <input
            className="input" type="search" value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(0); }}
            placeholder="Search businesses by name…" aria-label="Search businesses"
            style={{ marginBottom: "0.75rem" }}
          />
          <div className="row-wrap" style={{ gap: "0.5rem", marginBottom: "0.75rem" }}>
            {(["all", "subscribed", "trial", "free"] as const).map((f) => (
              <button key={f} type="button" onClick={() => setPlanFilter(f)}
                style={{ padding: "0.45rem 0.85rem", borderRadius: 999, cursor: "pointer",
                  border: planFilter === f ? "2px solid var(--accent)" : "1px solid var(--border)",
                  background: "var(--surface)", color: "var(--text)", textTransform: "capitalize" }}>
                {f}
              </button>
            ))}
          </div>
          {data.businesses.filter((b) =>
            tab === "Billing / Trials" ? (b.subscriptionStatus != null || b.inTrial)
            : planFilter === "all" ? true
            : planFilter === "subscribed" ? b.subscriptionStatus === "active"
            : planFilter === "trial" ? b.inTrial
            : b.subscriptionStatus !== "active" && !b.inTrial,
          ).map((b) => businessCard(b, tab === "Billing / Trials"))}
          {data.businesses.length === 0 && (
            <Card><p className="text-sm" style={{ margin: 0 }}>No businesses match.</p></Card>
          )}
          <div className="row-wrap" style={{ marginTop: "0.75rem", alignItems: "center", gap: "0.75rem" }}>
            <button type="button" className="btn-ghost" disabled={page === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}>← Previous</button>
            <span className="text-xs muted">Page {page + 1} of {pages} · {data.filteredTotal} businesses</span>
            <button type="button" className="btn-ghost" disabled={page + 1 >= pages}
              onClick={() => setPage((p) => p + 1)}>Next →</button>
          </div>
          {tab === "Billing / Trials" && <RefundCard />}
        </Section>
      )}

      {tab === "Support" && (
        <Section title="Support tickets">
          <div className="row-wrap" style={{ gap: "0.5rem", marginBottom: "0.75rem" }}>
            {["open", "waiting", "closed", "all"].map((s) => (
              <button key={s} type="button" onClick={() => setTicketStatus(s)}
                style={{ padding: "0.45rem 0.85rem", borderRadius: 999, cursor: "pointer",
                  border: ticketStatus === s ? "2px solid var(--accent)" : "1px solid var(--border)",
                  background: "var(--surface)", color: "var(--text)", textTransform: "capitalize" }}>
                {s}
              </button>
            ))}
          </div>
          {!tickets && <p className="text-sm muted">Loading tickets…</p>}
          {tickets && tickets.tickets.length === 0 && (
            <Card><p className="text-sm" style={{ margin: 0 }}>No {ticketStatus} tickets.</p></Card>
          )}
          {tickets?.tickets.map((tk) => (
            <Card key={tk.id}>
              <p className="text-sm" style={{ margin: 0 }}>
                <strong>#{tk.id}</strong> · {tk.business_name || "—"} · {tk.requester_name || ""} ({tk.requester_role || ""})
              </p>
              <p className="mt-1 text-xs muted">
                {tk.reply_email} · {tk.created_at.slice(0, 16).replace("T", " ")} · {tk.status}
              </p>
              <p className="mt-1 text-sm">{tk.message}</p>
              <div className="mt-2 row-wrap" style={{ gap: "0.5rem" }}>
                <a className="btn-ghost" style={{ padding: "0.5rem 0.9rem", borderRadius: 8, textDecoration: "none" }}
                  href={`mailto:${tk.reply_email}?subject=Re: FieldNDesk support %23${tk.id}`}>
                  Reply by email
                </a>
                {tk.status !== "closed" && (
                  <button type="button" className="btn-ghost"
                    onClick={() => void updateAdminTicket({ id: tk.id, status: "closed" })
                      .then(() => getAdminTickets(0, "", ticketStatus)).then(setTickets)}>
                    Mark closed
                  </button>
                )}
              </div>
            </Card>
          ))}
        </Section>
      )}

      {tab === "Login Help" && (
        <Section title="Login help">
          <Card>
            <label className="label" htmlFor="admin-help-email">User email</label>
            <input
              id="admin-help-email" className="input" type="email" value={email}
              onChange={(e) => setEmail(e.target.value)} placeholder="person@example.com"
            />
            <div className="mt-2 row-wrap">
              <PrimaryBtn ariaLabel="Send password reset" disabled={busy || !email.trim()} onClick={() => void help("password_reset")}>
                Send password reset
              </PrimaryBtn>
              <PrimaryBtn ariaLabel="Resend confirmation email" disabled={busy || !email.trim()} onClick={() => void help("resend_confirmation")}>
                Resend confirmation
              </PrimaryBtn>
            </div>
            <p className="mt-1 text-xs muted">
              The email goes to the user — you never see their link or password. Every action is audit-logged.
            </p>
            {note && <p className="mt-1 text-sm" role="status">{note}</p>}
            <ErrBox error={helpError} />
          </Card>
        </Section>
      )}

      {tab === "System Logs" && (
        <Section title="System logs">
          <p className="text-xs muted" style={{ marginTop: 0 }}>
            Signups, businesses, trials, checkout attempts, support tickets, password resets,
            admin actions and server errors — newest first. No passwords or secrets are logged.
          </p>
          <input
            className="input" type="search" value={logSearch}
            onChange={(e) => { setLogSearch(e.target.value); setLogPage(0); }}
            placeholder="Search message, business, or email…" aria-label="Search system logs"
            style={{ marginBottom: "0.75rem" }}
          />
          <select
            className="input" value={logType} aria-label="Filter by event type"
            onChange={(e) => { setLogType(e.target.value); setLogPage(0); }}
            style={{ marginBottom: "0.75rem" }}
          >
            <option value="all">All event types</option>
            {SYSTEM_EVENT_TYPES.map((t) => (
              <option key={t} value={t}>{t.replaceAll("_", " ")}</option>
            ))}
          </select>
          {!logs && <p className="text-sm muted">Loading logs…</p>}
          {logs && logs.events.length === 0 && (
            <Card><p className="text-sm" style={{ margin: 0 }}>No log events match.</p></Card>
          )}
          {logs?.events.map((ev) => (
            <Card key={ev.id}>
              <p className="text-sm" style={{ margin: 0 }}>
                <strong>{ev.event_type.replaceAll("_", " ")}</strong>
                {ev.level !== "info" ? ` · ${ev.level}` : ""} — {ev.message}
              </p>
              <p className="mt-1 text-xs muted">
                {ev.created_at.slice(0, 19).replace("T", " ")} UTC
                {ev.business_name ? ` · ${ev.business_name}` : ""}
                {ev.actor_email ? ` · ${ev.actor_email}` : ""}
              </p>
            </Card>
          ))}
          {logs && (
            <div className="row-wrap" style={{ marginTop: "0.75rem", alignItems: "center", gap: "0.75rem" }}>
              <button type="button" className="btn-ghost" disabled={logPage === 0}
                onClick={() => setLogPage((p) => Math.max(0, p - 1))}>← Previous</button>
              <span className="text-xs muted">
                Page {logPage + 1} of {Math.max(1, Math.ceil(logs.total / logs.pageSize))} · {logs.total} events
              </span>
              <button type="button" className="btn-ghost" disabled={(logPage + 1) * logs.pageSize >= logs.total}
                onClick={() => setLogPage((p) => p + 1)}>Next →</button>
            </div>
          )}
        </Section>
      )}

      {tab === "Audit Log" && (
        <Section title="Admin audit log">
          <Card>
            {data.recentAdminActions.length === 0 ? (
              <p className="text-sm" style={{ margin: 0 }}>Nothing logged yet.</p>
            ) : data.recentAdminActions.map((a, i) => (
              <p key={i} className="text-xs" style={{ margin: i === 0 ? 0 : "0.25rem 0 0" }}>
                {a.created_at.slice(0, 16).replace("T", " ")} · {a.admin_email} · {a.action}
                {a.target ? ` · ${a.target}` : ""}
              </p>
            ))}
          </Card>
        </Section>
      )}
    </div>
  );
}

/**
 * Refund a business's latest subscription payment (Billing tab).
 * Test-mode only until live billing is approved — the server refuses
 * live Stripe keys. Deliberate REFUND confirmation + reason, both
 * audit-logged. Refunding does not cancel the subscription.
 */
function RefundCard() {
  const [workspaceId, setWorkspaceId] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ready =
    Number(workspaceId) > 0 && reason.trim() && confirm.trim() === "REFUND";
  const submit = async () => {
    setBusy(true); setNote(null); setError(null);
    try {
      const r = await adminRefundSubscription({
        workspaceId: Number(workspaceId),
        ...(amount.trim() ? { amountDollars: Number(amount) } : {}),
        reason: reason.trim(),
        confirm: confirm.trim(),
      });
      setNote(
        `Refunded $${(r.amountCents / 100).toFixed(2)} to ${r.businessName ?? `business #${workspaceId}`} (refund ${r.refundId}, ${r.status ?? "pending"}). The subscription itself was not cancelled.`,
      );
      setConfirm("");
    } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Card>
      <p className="text-sm" style={{ margin: 0, fontWeight: 600 }}>
        Refund a subscription payment
      </p>
      <p className="mt-1 text-xs muted">
        Refunds the business&apos;s latest paid subscription invoice, full or
        partial. Test mode only until live billing is approved. This does not
        cancel their subscription. Every refund is audit-logged.
      </p>
      <label className="label" htmlFor="refund-workspace">Business # (shown on each card above)</label>
      <input id="refund-workspace" className="input" inputMode="numeric" value={workspaceId}
        onChange={(e) => setWorkspaceId(e.target.value)} placeholder="e.g. 12" />
      <label className="label" htmlFor="refund-amount">Amount in dollars (blank = full payment)</label>
      <input id="refund-amount" className="input" inputMode="decimal" value={amount}
        onChange={(e) => setAmount(e.target.value)} placeholder="Blank for full refund" />
      <label className="label" htmlFor="refund-reason">Reason (goes in the audit log)</label>
      <input id="refund-reason" className="input" value={reason}
        onChange={(e) => setReason(e.target.value)} placeholder="e.g. charged twice, customer asked" />
      <label className="label" htmlFor="refund-confirm">Type REFUND to confirm</label>
      <input id="refund-confirm" className="input" value={confirm}
        onChange={(e) => setConfirm(e.target.value)} placeholder="REFUND" />
      <div className="mt-2 row-wrap">
        <PrimaryBtn ariaLabel="Issue refund" disabled={busy || !ready} onClick={() => void submit()}>
          {busy ? "Refunding…" : "Issue refund"}
        </PrimaryBtn>
      </div>
      {note && <p className="mt-1 text-sm" role="status">{note}</p>}
      <ErrBox error={error} />
    </Card>
  );
}

"use client";

// Admin backend screen (Rob, Dec 16, 2026): counts, businesses,
// login help. Only platform admins can load the data; everyone else
// gets a plain refusal from the server.

import { useState } from "react";
import { adminLoginHelp, getAdminOverview } from "@/lib/actions/admin";
import { Card, ErrBox, PrimaryBtn, Section } from "@/components/ui";
import { useLoad } from "@/components/outbox-context";
import { errText } from "@/lib/helpers";

export function AdminView() {
  const overview = useLoad(() => getAdminOverview());
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const help = async (kind: "password_reset" | "resend_confirmation") => {
    if (!email.trim()) return;
    setBusy(true);
    setNote(null);
    setError(null);
    try {
      const r = await adminLoginHelp({ email: email.trim(), kind });
      setNote(
        kind === "password_reset"
          ? `Password reset email sent to ${r.email}.`
          : `Confirmation email resent to ${r.email}.`,
      );
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  if (overview.loading) return <p className="text-sm muted">Loading admin…</p>;
  if (overview.error || !overview.data) {
    return (
      <Section title="Admin">
        <Card>
          <p className="text-sm" style={{ margin: 0 }}>
            This area is for platform admins only.
          </p>
        </Card>
      </Section>
    );
  }
  const d = overview.data;
  const t = d.totals;
  return (
    <div>
      <Section title="Platform">
        <Card>
          <p className="text-sm" style={{ margin: 0 }}>
            <strong>{t.businesses}</strong> businesses · <strong>{t.members}</strong> members
            ({t.office} office, {t.field} field) · <strong>{t.jobs}</strong> jobs total
            ({t.jobsThisMonth} this month) · <strong>{t.inTrial}</strong> in free trial ·{" "}
            <strong>{t.subscribed}</strong> subscribed
          </p>
          <p className="mt-1 text-xs muted">Signed in as admin: {d.adminEmail}</p>
        </Card>
      </Section>

      <Section title="Login help">
        <Card>
          <label className="label" htmlFor="admin-help-email">User email</label>
          <input
            id="admin-help-email"
            className="input"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="person@example.com"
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
            The email goes to the user — you never see their link or password. Every
            action is logged below.
          </p>
          {note && <p className="mt-1 text-sm" role="status">{note}</p>}
          <ErrBox error={error} />
        </Card>
      </Section>

      <Section title="Businesses">
        {d.businesses.map((b) => (
          <Card key={b.id}>
            <p className="text-sm" style={{ margin: 0 }}>
              <strong>{b.businessName || "(unnamed)"}</strong>
              {b.trade ? ` · ${b.trade}` : ""}{b.size ? ` · ${b.size}` : ""}
            </p>
            <p className="mt-1 text-xs muted">
              Owner {b.ownerName || "—"} · {b.memberCount} members ({b.officeCount} office,{" "}
              {b.fieldCount} field) · {b.jobsTotal} jobs ({b.jobsThisMonth} this month) ·{" "}
              {b.subscriptionStatus === "active"
                ? "subscribed"
                : b.inTrial
                  ? `free trial until ${b.trialEndsAt?.slice(0, 10)}`
                  : "free plan"}
              {b.createdAt ? ` · joined ${b.createdAt.slice(0, 10)}` : ""}
            </p>
          </Card>
        ))}
        {d.businesses.length === 0 && (
          <Card><p className="text-sm" style={{ margin: 0 }}>No businesses yet.</p></Card>
        )}
      </Section>

      <Section title="Recent admin actions">
        <Card>
          {d.recentAdminActions.length === 0 ? (
            <p className="text-sm" style={{ margin: 0 }}>Nothing logged yet.</p>
          ) : (
            d.recentAdminActions.map((a, i) => (
              <p key={i} className="text-xs" style={{ margin: i === 0 ? 0 : "0.25rem 0 0" }}>
                {a.created_at.slice(0, 16).replace("T", " ")} · {a.admin_email} · {a.action}
                {a.target ? ` · ${a.target}` : ""}
              </p>
            ))
          )}
        </Card>
      </Section>
    </div>
  );
}

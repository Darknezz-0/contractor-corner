"use client";

// Customer sign form on the public approval page: typed name +
// explicit consent, one gold primary. Deposit is manual-pay wording
// only — this page never takes payment.

import { useState } from "react";
import { signApproval } from "@/lib/actions/outgoing";
import { money } from "@/lib/helpers";

export function ApproveForm({
  token,
  businessName,
  totalCents,
  depositCents,
}: {
  token: string;
  businessName: string;
  totalCents: number;
  depositCents: number;
}) {
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const sign = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await signApproval({ token, name: name.trim(), consent: true });
      if (r.ok) setDone(true);
      else setError(r.error);
    } catch {
      setError("Something went wrong — try again, or contact the business.");
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="card card-accent-border">
        <p className="section-title" style={{ fontSize: "1.1rem" }}>✓ Approved — thank you, {name.trim()}.</p>
        <p className="mt-1 text-sm">
          {businessName} has your approval for {money(totalCents)}.
          {depositCents > 0
            ? ` Please pay the ${money(depositCents)} deposit directly to ${businessName} by cash, check, or the payment app you discussed. This page did not take any payment.`
            : " They'll be in touch about scheduling."}
        </p>
        <p className="mt-1 text-xs muted">Keep this page or screenshot it for your records.</p>
      </div>
    );
  }

  return (
    <div className="card card-accent-border">
      <p className="section-title" style={{ fontSize: "1.1rem" }}>Approve this estimate</p>
      <label className="label" htmlFor="approve-name">Type your full name to sign</label>
      <input
        id="approve-name"
        className="input"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Your full name"
        autoComplete="name"
      />
      <label className="mt-2 text-sm" style={{ display: "flex", gap: "0.6rem", alignItems: "flex-start" }}>
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
          style={{ marginTop: "0.2rem", width: "1.2rem", height: "1.2rem" }}
        />
        <span>
          I approve this estimate for {money(totalCents)} and agree that typing my
          name here is my electronic signature.
          {depositCents > 0
            ? ` I understand a ${money(depositCents)} deposit is requested and I pay ${businessName} directly — this page does not take payment.`
            : ""}
        </span>
      </label>
      {error && <p className="error text-sm mt-2" role="alert">{error}</p>}
      <div className="mt-3">
        <button
          type="button"
          className="btn-accent btn-metal-accent"
          disabled={busy || name.trim().length < 2 || !consent}
          onClick={() => void sign()}
          aria-label="Approve and sign this estimate"
          style={{ width: "100%", padding: "1rem", fontSize: "1.05rem" }}
        >
          {busy ? "Recording…" : `Approve — ${money(totalCents)}`}
        </button>
      </div>
      <p className="mt-2 text-xs muted">
        Questions or changes? Contact {businessName} before approving — approving
        here tells them to schedule the work.
      </p>
    </div>
  );
}

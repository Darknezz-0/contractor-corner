"use client";

// Draft-and-approve cards (MyCo verdict, Jan 2, 2027): every
// outgoing money/customer action is drafted first and only goes out
// on an office tap — Send / Edit / Discard. One gold primary per
// card. Office/Solo only; these never render for field seats and
// the server actions refuse field anyway.

import { useMemo, useRef, useState } from "react";
import {
  createApprovalLink,
  createVoiceInvoice,
  listApprovalLinks,
  listFollowups,
  listVoiceInvoiceTargets,
  revokeApprovalLink,
  sendFollowup,
  type FollowupItem,
} from "@/lib/actions/outgoing";
import { amountSanityFlag, parseVoiceInvoice } from "@/lib/outgoing-core";
import { Card, ErrBox, GhostBtn, PrimaryBtn, Section } from "@/components/ui";
import { MicButton, appendDictated } from "@/components/dictate";
import { useLoad } from "@/components/outbox-context";
import { errText, money, parseDollars } from "@/lib/helpers";

function CopyBox({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2">
      <textarea className="input" rows={5} readOnly value={text} aria-label={label} />
      <div className="mt-1">
        <GhostBtn
          ariaLabel={label}
          onClick={() => {
            void navigator.clipboard?.writeText(text).then(() => setCopied(true)).catch(() => undefined);
          }}
        >
          {copied ? "✓ Copied" : "Copy"}
        </GhostBtn>
      </div>
    </div>
  );
}

// --- Approval link card (job Estimate section, office only) -----------

export function ApprovalLinkCard({
  jobId,
  customerName,
  customerEmail,
  customerPhone,
  totalCents,
  onChange,
}: {
  jobId: number;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  totalCents: number;
  onChange: () => void;
}) {
  const links = useLoad(() => listApprovalLinks({ jobId }), `approval-links-${jobId}`);
  const [open, setOpen] = useState(false);
  const [deposit, setDeposit] = useState("");
  const [expiryDays, setExpiryDays] = useState("14");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    url: string;
    emailed: boolean;
    copyText: string;
    number: string;
  } | null>(null);

  const depositCents = parseDollars(deposit) ?? 0;
  const signed = links.data?.find((l) => l.status === "signed");
  const pending = links.data?.find((l) => l.status === "pending" && !l.expired);

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await createApprovalLink({
        jobId,
        depositCents,
        expiryDays: Math.min(90, Math.max(1, Number(expiryDays) || 14)),
      });
      setResult(r);
      setOpen(false);
      void links.reload();
      onChange();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (linkId: number) => {
    setBusy(true);
    setError(null);
    try {
      await revokeApprovalLink({ linkId });
      void links.reload();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="card-accent-border">
      <p className="section-title" style={{ fontSize: "1rem" }}>
        Customer approval link
      </p>
      {signed ? (
        <p className="mt-1 text-sm ok-text" role="status">
          ✓ Approved and signed{signed.signedName ? ` by ${signed.signedName}` : ""}
          {signed.signedAt ? ` on ${signed.signedAt.slice(0, 10)}` : ""} — {money(signed.totalCents)}
          {signed.depositCents > 0
            ? `. Deposit requested ${money(signed.depositCents)} — collect it directly; it isn't collected through FieldNDesk.`
            : "."}
        </p>
      ) : pending ? (
        <p className="mt-1 text-sm" role="status">
          Link sent{pending.sentTo ? ` to ${pending.sentTo}` : ""} — waiting on{" "}
          {customerName || "the customer"}. Expires {pending.expiresAt.slice(0, 10)}.
        </p>
      ) : (
        <p className="mt-1 text-sm muted">
          Send {customerName || "the customer"} a link to review this estimate and
          approve it with their name. You check the card first — nothing goes out
          until you tap Send.
        </p>
      )}
      <ErrBox error={error} />
      {result && (
        <div className="mt-2">
          <p className="text-sm ok-text" role="status">
            ✓ Estimate {result.number} approval link created
            {result.emailed
              ? ` and emailed to ${customerEmail}.`
              : customerEmail
                ? " — email didn't go through, copy the message below and text it."
                : " — no email on file, copy the message below and text it."}
          </p>
          <CopyBox text={result.copyText} label="Copy the approval message" />
        </div>
      )}
      {!open ? (
        <div className="mt-2 row-wrap">
          <PrimaryBtn
            ariaLabel="Create a customer approval link"
            disabled={busy || totalCents <= 0}
            onClick={() => setOpen(true)}
          >
            {pending ? "Send a new approval link" : "Send approval link"}
          </PrimaryBtn>
          {pending && (
            <GhostBtn ariaLabel="Turn off the pending approval link" disabled={busy} onClick={() => void revoke(pending.id)}>
              Turn off link
            </GhostBtn>
          )}
        </div>
      ) : (
        <div className="mt-2" style={{ borderTop: "1px solid var(--border)", paddingTop: "0.75rem" }}>
          <p className="text-sm" style={{ margin: 0 }}>
            To: <strong>{customerName || "Customer"}</strong>
            {customerEmail ? ` · ${customerEmail}` : customerPhone ? ` · text ${customerPhone} (you copy + send)` : " · no email/phone on file — you'll copy the link"}
          </p>
          <p style={{ fontSize: "2rem", fontWeight: 800, margin: "0.4rem 0" }}>{money(totalCents)}</p>
          <div className="form-row">
            <div style={{ flex: 1, minWidth: "8rem" }}>
              <label className="label" htmlFor="approval-deposit">Deposit requested $ (optional)</label>
              <input
                id="approval-deposit"
                className="input"
                inputMode="decimal"
                value={deposit}
                onChange={(e) => setDeposit(e.target.value)}
                placeholder="0"
              />
            </div>
            <div style={{ width: "7rem" }}>
              <label className="label" htmlFor="approval-expiry">Link lasts (days)</label>
              <input
                id="approval-expiry"
                className="input"
                inputMode="numeric"
                value={expiryDays}
                onChange={(e) => setExpiryDays(e.target.value)}
              />
            </div>
          </div>
          <p className="mt-1 text-xs muted">
            {depositCents > 0
              ? `The page asks for a ${money(depositCents)} deposit paid directly to you (cash, check, or payment app). FieldNDesk doesn't collect it.`
              : "No deposit requested. The customer reviews the frozen estimate and signs with their name."}
          </p>
          <div className="mt-2 row-wrap">
            <PrimaryBtn ariaLabel="Send the approval link" disabled={busy || depositCents > totalCents} onClick={() => void send()}>
              {busy ? "Sending…" : customerEmail ? "Send" : "Create link"}
            </PrimaryBtn>
            <GhostBtn ariaLabel="Discard this approval draft" disabled={busy} onClick={() => setOpen(false)}>
              Discard
            </GhostBtn>
          </div>
          {depositCents > totalCents && (
            <p className="error text-sm mt-1">Deposit can&apos;t be more than the total.</p>
          )}
        </div>
      )}
    </Card>
  );
}

// --- Follow-ups card (Money tab, office only) --------------------------

function FollowupRow({ item, onDone }: { item: FollowupItem; onDone: () => void }) {
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState(item.subject);
  const [body, setBody] = useState(item.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ channel: string; copyText: string } | null>(null);
  const [discarded, setDiscarded] = useState(false);

  if (discarded) return null;

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await sendFollowup({
        kind: item.kind,
        refId: item.refId,
        jobId: item.jobId,
        subject,
        body,
      });
      if (!r.ok) {
        setError(r.error);
      } else {
        setResult(r);
      }
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <p className="text-sm" style={{ margin: 0 }}>
        <strong>{item.kind === "quote" ? "Unsigned estimate" : "Unpaid invoice"} {item.docNumber}</strong>{" "}
        · {item.customerName} · {item.jobTitle}
      </p>
      <p style={{ fontSize: "1.5rem", fontWeight: 800, margin: "0.3rem 0" }}>
        {money(item.amountCents)}
        <span className="text-xs muted" style={{ fontWeight: 400 }}>
          {" "}· {item.ageDays} days old · to {item.customerEmail || "no email — copy + text it"}
        </span>
      </p>
      <ErrBox error={error} />
      {result ? (
        <div>
          <p className="text-sm ok-text" role="status">
            {result.channel === "email"
              ? `✓ Emailed to ${item.customerEmail}. It won't be suggested again for a week.`
              : "Copy this and text it from your phone — it won't be suggested again for a week."}
          </p>
          {result.channel !== "email" && <CopyBox text={result.copyText} label="Copy the follow-up message" />}
          <div className="mt-1">
            <GhostBtn ariaLabel="Done with this follow-up" onClick={onDone}>Done</GhostBtn>
          </div>
        </div>
      ) : editing ? (
        <div>
          <label className="label" htmlFor={`fu-subject-${item.kind}-${item.refId}`}>Subject</label>
          <input
            id={`fu-subject-${item.kind}-${item.refId}`}
            className="input"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
          />
          <label className="label mt-2" htmlFor={`fu-body-${item.kind}-${item.refId}`}>Message</label>
          <textarea
            id={`fu-body-${item.kind}-${item.refId}`}
            className="input"
            rows={7}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <div className="mt-2 row-wrap">
            <PrimaryBtn ariaLabel="Send this follow-up" disabled={busy} onClick={() => void send()}>
              {busy ? "Sending…" : item.customerEmail ? "Send" : "Save + copy"}
            </PrimaryBtn>
            <GhostBtn ariaLabel="Discard this follow-up" disabled={busy} onClick={() => setDiscarded(true)}>
              Discard
            </GhostBtn>
          </div>
        </div>
      ) : (
        <div>
          <p className="text-sm muted" style={{ whiteSpace: "pre-wrap" }}>{body}</p>
          <div className="mt-2 row-wrap">
            <PrimaryBtn ariaLabel="Send this follow-up" disabled={busy} onClick={() => void send()}>
              {busy ? "Sending…" : item.customerEmail ? "Send" : "Save + copy"}
            </PrimaryBtn>
            <GhostBtn ariaLabel="Edit this follow-up" disabled={busy} onClick={() => setEditing(true)}>
              Edit
            </GhostBtn>
            <GhostBtn ariaLabel="Discard this follow-up" disabled={busy} onClick={() => setDiscarded(true)}>
              Discard
            </GhostBtn>
          </div>
        </div>
      )}
    </Card>
  );
}

export function FollowupsCard() {
  const followups = useLoad(() => listFollowups(), "followups");
  if (followups.loading || followups.error || !followups.data || followups.data.length === 0) {
    return null;
  }
  return (
    <Section title="Follow-ups ready to send">
      <p className="text-sm muted" style={{ marginTop: 0 }}>
        Drafted for you — nothing sends until you tap Send on a card.
      </p>
      {followups.data.map((item) => (
        <FollowupRow
          key={`${item.kind}-${item.refId}`}
          item={item}
          onDone={() => void followups.reload()}
        />
      ))}
    </Section>
  );
}

// --- Voice-to-draft invoice card (Money tab, office only) --------------

export function VoiceInvoiceCard() {
  const targets = useLoad(() => listVoiceInvoiceTargets(), "voice-invoice-targets");
  const [text, setText] = useState("");
  const textRef = useRef("");
  const [draft, setDraft] = useState<null | {
    customerId: number;
    jobId: number | null;
    total: string;
    materials: string;
    description: string;
    idempotencyKey: string;
  }>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    number: string;
    totalCents: number;
    emailed: boolean;
    copyText: string;
    alreadyCreated: boolean;
  } | null>(null);

  const customers = useMemo(() => targets.data?.customers ?? [], [targets.data]);
  const parsed = useMemo(
    () => (text.trim() ? parseVoiceInvoice(text, customers) : null),
    [text, customers],
  );

  const makeDraft = (customerId: number) => {
    if (!parsed) return;
    const customer = customers.find((c) => c.id === customerId);
    setDraft({
      customerId,
      jobId: customer?.jobs.length === 1 ? customer.jobs[0].id : null,
      total: parsed.totalCents !== null ? String(parsed.totalCents / 100) : "",
      materials: parsed.materialsCents !== null ? String(parsed.materialsCents / 100) : "",
      description: parsed.description,
      idempotencyKey: `voice-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
    });
    setResult(null);
    setError(null);
  };

  const customer = draft ? customers.find((c) => c.id === draft.customerId) : undefined;
  const job = customer?.jobs.find((j) => j.id === draft?.jobId);
  const totalCents = draft ? (parseDollars(draft.total) ?? 0) : 0;
  const materialsCents = draft ? (parseDollars(draft.materials) ?? 0) : 0;
  const sanity = draft ? amountSanityFlag(totalCents, customer?.averageInvoiceCents ?? null) : null;
  const estimateMismatch =
    job && job.approvedTotalCents > 0 && job.approvedTotalCents !== totalCents
      ? `This job's approved estimate is ${money(job.approvedTotalCents)}. A spoken amount that doesn't match can't invoice here — match it, or invoice from the job page.`
      : null;

  const send = async () => {
    if (!draft || !draft.jobId) return;
    setBusy(true);
    setError(null);
    try {
      const r = await createVoiceInvoice({
        jobId: draft.jobId,
        totalCents,
        materialsCents,
        description: draft.description.trim() || "Work completed",
        idempotencyKey: draft.idempotencyKey,
      });
      if (!r.ok) {
        setError(r.error);
      } else {
        setResult(r);
        setDraft(null);
        setText("");
        textRef.current = "";
        void targets.reload();
      }
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Voice invoice">
      <Card className="card-accent-border">
        <p className="text-sm muted" style={{ marginTop: 0 }}>
          Say it like: “Send Cheryl an invoice for $400 for deck repair, materials
          $120.” Advisor drafts the card — you check it, then Send. Nothing goes
          out on its own.
        </p>
        <label className="label capture-label" htmlFor="voice-invoice-text">
          🎤 Talk or type the invoice
        </label>
        <textarea
          id="voice-invoice-text"
          className="input capture-input"
          rows={3}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            textRef.current = e.target.value;
          }}
          placeholder="Example: Send Cheryl an invoice for $400 for deck repair, materials $120"
        />
        <div className="mt-2 row-wrap">
          <MicButton
            label="voice invoice"
            onAppend={(chunk) => {
              textRef.current = appendDictated(textRef.current, chunk);
              setText(textRef.current);
            }}
          />
          {parsed && parsed.matches.length === 1 && (
            <PrimaryBtn
              ariaLabel="Draft this invoice for review"
              disabled={busy || parsed.totalCents === null}
              onClick={() => makeDraft(parsed.matches[0].id)}
            >
              Draft invoice
            </PrimaryBtn>
          )}
        </div>
        {parsed && parsed.totalCents === null && (
          <p className="text-sm mt-1">I need an amount — say it like “for $400”.</p>
        )}
        {parsed && parsed.matches.length === 0 && parsed.totalCents !== null && (
          <div className="mt-2">
            <p className="text-sm">Which customer? I won&apos;t guess.</p>
            <div className="row-wrap mt-1">
              {customers.slice(0, 12).map((c) => (
                <GhostBtn key={c.id} ariaLabel={`Invoice ${c.name}`} onClick={() => makeDraft(c.id)}>
                  {c.name}
                </GhostBtn>
              ))}
            </div>
          </div>
        )}
        {parsed && parsed.matches.length > 1 && (
          <div className="mt-2">
            <p className="text-sm">More than one match — which one?</p>
            <div className="row-wrap mt-1">
              {parsed.matches.map((c) => (
                <GhostBtn key={c.id} ariaLabel={`Invoice ${c.name}`} onClick={() => makeDraft(c.id)}>
                  {c.name}
                </GhostBtn>
              ))}
            </div>
          </div>
        )}
        <ErrBox error={error} />
        {result && (
          <div className="mt-2">
            <p className="text-sm ok-text" role="status">
              ✓ Invoice {result.number} created for {money(result.totalCents)}
              {result.alreadyCreated ? " (already created — no duplicate)" : ""}
              {result.emailed
                ? " and emailed to the customer."
                : ". Copy the message below to text it, or it's on the job page."}
            </p>
            {!result.emailed && result.copyText && (
              <CopyBox text={result.copyText} label="Copy the invoice message" />
            )}
          </div>
        )}
        {draft && customer && (
          <div className="mt-3" style={{ borderTop: "1px solid var(--border)", paddingTop: "0.75rem" }}>
            <p className="text-sm" style={{ margin: 0 }}>
              Invoice <strong>{customer.name}</strong>
              {customer.email ? ` · ${customer.email}` : " · no email — copy + text it"}
            </p>
            <p style={{ fontSize: "2.2rem", fontWeight: 800, margin: "0.3rem 0" }}>
              {money(totalCents)}
            </p>
            {sanity && <p className="error text-sm" role="alert">⚠ {sanity}</p>}
            <label className="label" htmlFor="voice-invoice-job">Job</label>
            {customer.jobs.length === 0 ? (
              <p className="text-sm">
                {customer.name} has no open job. Create the job first, then invoice
                it here — that keeps the money tied to real work.
              </p>
            ) : (
              <select
                id="voice-invoice-job"
                className="input"
                value={draft.jobId ?? ""}
                onChange={(e) =>
                  setDraft({ ...draft, jobId: e.target.value ? Number(e.target.value) : null })
                }
              >
                <option value="">Choose the job…</option>
                {customer.jobs.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.title} ({j.status.replace("_", " ")})
                    {j.approvedTotalCents > 0 ? ` — estimate ${money(j.approvedTotalCents)}` : ""}
                  </option>
                ))}
              </select>
            )}
            <div className="form-row mt-2">
              <div style={{ flex: 1, minWidth: "8rem" }}>
                <label className="label" htmlFor="voice-invoice-total">Total $</label>
                <input
                  id="voice-invoice-total"
                  className="input"
                  inputMode="decimal"
                  value={draft.total}
                  onChange={(e) => setDraft({ ...draft, total: e.target.value })}
                />
              </div>
              <div style={{ flex: 1, minWidth: "8rem" }}>
                <label className="label" htmlFor="voice-invoice-materials">Materials $ (optional)</label>
                <input
                  id="voice-invoice-materials"
                  className="input"
                  inputMode="decimal"
                  value={draft.materials}
                  onChange={(e) => setDraft({ ...draft, materials: e.target.value })}
                  placeholder="0"
                />
              </div>
            </div>
            <label className="label mt-2" htmlFor="voice-invoice-desc">Description</label>
            <input
              id="voice-invoice-desc"
              className="input"
              value={draft.description}
              onChange={(e) => setDraft({ ...draft, description: e.target.value })}
            />
            {materialsCents > 0 && materialsCents < totalCents && (
              <p className="mt-1 text-xs muted">
                Lines: Materials {money(materialsCents)} + {draft.description || "Work"}{" "}
                {money(totalCents - materialsCents)} (the remainder — check it&apos;s right).
              </p>
            )}
            {job && job.approvedTotalCents === totalCents && totalCents > 0 && (
              <p className="mt-1 text-xs muted">
                Matches the job&apos;s approved estimate — the estimate lines are what
                gets invoiced.
              </p>
            )}
            {estimateMismatch && <p className="error text-sm mt-1">{estimateMismatch}</p>}
            <div className="mt-2 row-wrap">
              <PrimaryBtn
                ariaLabel="Send this invoice"
                disabled={busy || !draft.jobId || totalCents <= 0 || Boolean(estimateMismatch)}
                onClick={() => void send()}
              >
                {busy ? "Sending…" : "Send"}
              </PrimaryBtn>
              <GhostBtn ariaLabel="Discard this invoice draft" disabled={busy} onClick={() => setDraft(null)}>
                Discard
              </GhostBtn>
            </div>
          </div>
        )}
      </Card>
    </Section>
  );
}

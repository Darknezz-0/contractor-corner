// Customers tab — ported from the v2 client (App.tsx CustomersView):
// list with job counts and active jobs, add/edit form, delete
// (office only in the standalone), offline queueing via the outbox.
"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { deleteCustomer, listCustomers, saveCustomer } from "@/lib/actions/customers";
import { listJobs } from "@/lib/actions/jobs";
import { getState } from "@/lib/actions/state";
import { useLoad, useOutbox, type CaptureFn } from "@/components/outbox-context";
import { Card, ErrBox, GhostBtn, PrimaryBtn, StatusChip } from "@/components/ui";
import { errText, money, newClientId } from "@/lib/helpers";
import type { Capture } from "@/lib/outbox";
import type { Customer } from "@/lib/types";
import { HeadingIcon } from "@/components/heading-icon";

export function CustomersView() {
  const router = useRouter();
  const { capture, captures: outbox } = useOutbox();
  const stateLoad = useLoad(() => getState());
  const role = stateLoad.data?.role ?? "field";
  const customers = useLoad(() => listCustomers());
  const jobs = useLoad(() => listJobs());
  const [editing, setEditing] = useState<Customer | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);

  const del = async (c: Customer) => {
    if (c.jobCount === 0 && !window.confirm(`Delete ${c.name}? This can't be undone.`)) return;
    setDeletingId(c.id);
    setError(null);
    try {
      const result = await deleteCustomer({ customerId: c.id });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setNotice(`${c.name} deleted.`);
      void customers.reload();
    } catch (e) {
      setError(errText(e));
    } finally {
      setDeletingId(null);
    }
  };

  const list = customers.data?.customers ?? [];
  const queued = outbox.filter((c) => c.kind === "customer");

  return (
    <div>
      <div className="page-head">
        <h2 className="page-title"><HeadingIcon icon="users" />Customers</h2>
        <PrimaryBtn
          onClick={() => {
            setError(null);
            setNotice(null);
            setEditing(null);
            setShowForm((s) => !s);
          }}
        >
          {showForm ? "Close" : "+ New customer"}
        </PrimaryBtn>
      </div>
      <p className="page-subtitle">People you work for. Tap a name to see their jobs.</p>
      <ErrBox error={error} />
      {notice && <p className="notice" role="status">{notice}</p>}
      {(showForm || editing) && (
        <CustomerForm
          initial={editing}
          capture={capture}
          onDone={() => {
            setError(null);
            setShowForm(false);
            setEditing(null);
            void customers.reload();
          }}
          onQueued={() => {
            setShowForm(false);
            setEditing(null);
            setNotice("Saved on this phone — the customer syncs as soon as there's signal.");
          }}
        />
      )}
      {queued.length > 0 && (
        <ul className="list" aria-label="Customers waiting to sync">
          {queued.map((c) => (
            <li key={c.clientId}>
              <Card className="card-dashed">
                <p className="font-display" style={{ fontSize: "1.25rem", lineHeight: "1.5rem", fontWeight: 600, textTransform: "uppercase", margin: 0 }}>
                  {String(c.payload.name ?? "Customer")}
                </p>
                <p className="mt-1 text-sm warn-text" style={{ fontWeight: 600, margin: 0 }}>
                  On this phone — waiting to sync
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {customers.loading ? (
        <p className="center muted" style={{ padding: "2rem 0" }}>Loading customers…</p>
      ) : customers.error ? (
        <div className="center" style={{ padding: "2rem 0" }}>
          <p className="error">Customers didn&apos;t load.</p>
          <div className="mt-3">
            <GhostBtn onClick={() => void customers.reload()}>Try again</GhostBtn>
          </div>
        </div>
      ) : list.length === 0 && queued.length === 0 ? (
        <Card className="center">
          <p className="font-display" style={{ fontSize: "1.25rem", fontWeight: 600, textTransform: "uppercase", margin: 0 }}>
            No customers yet
          </p>
          <p className="mt-1 text-sm muted">Add your first customer here, or add them right in the New job form.</p>
          {!showForm && (
            <div className="mt-3">
              <PrimaryBtn onClick={() => { setError(null); setNotice(null); setEditing(null); setShowForm(true); }}>+ New customer</PrimaryBtn>
            </div>
          )}
        </Card>
      ) : (
        <ul className="list">
          {list.map((c) => (
            <li key={c.id}>
              <Card>
                <div className="row-between">
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <button
                      type="button"
                      aria-expanded={openId === c.id}
                      aria-label={`${openId === c.id ? "Close" : "Open"} ${c.name} details and jobs`}
                      onClick={() => { setError(null); setOpenId(openId === c.id ? null : c.id); }}
                      style={{ display: "block", width: "100%", minHeight: 52, textAlign: "left", background: "none", border: "none", padding: 0, color: "inherit", cursor: "pointer" }}
                    >
                      <span className="font-display" style={{ display: "block", fontSize: "1.25rem", lineHeight: "1.5rem", fontWeight: 600, textTransform: "uppercase", overflowWrap: "anywhere" }}>
                        {c.name} {openId === c.id ? "▾" : "›"}
                      </span>
                      <span className="text-sm" style={{ color: "var(--accent)" }}>Tap for details &amp; jobs</span>
                    </button>
                    <p className="mt-1 text-sm muted" style={{ margin: "0.125rem 0 0" }}>
                      {c.phone || "No phone"}
                      {c.address ? ` · ${c.address}` : ""}
                    </p>
                    <p className="text-sm muted" style={{ margin: 0 }}>
                      {c.jobCount} job{c.jobCount === 1 ? "" : "s"}
                      {(jobs.data?.jobs ?? [])
                        .filter((j) => j.customerId === c.id && !j.archived && j.status !== "paid" && j.status !== "cancelled")
                        .slice(0, 3)
                        .map((j) => ` · ${j.title}`)
                        .join("")}
                    </p>
                    {c.notes && <p className="mt-1 text-sm" style={{ margin: "0.25rem 0 0" }}>{c.notes}</p>}
                  </div>
                  <div style={{ display: "flex", flexShrink: 0, flexDirection: "column", gap: "0.375rem" }}>
                    {c.phone && (
                      <a href={`tel:${c.phone}`} aria-label={`Call ${c.name}`} className="tel-link">
                        Call
                      </a>
                    )}
                    <GhostBtn ariaLabel={`Edit ${c.name}`} onClick={() => { setError(null); setNotice(null); setShowForm(false); setEditing(c); }}>
                      Edit
                    </GhostBtn>
                    {role === "office" && (
                      <GhostBtn
                        ariaLabel={`Delete ${c.name}`}
                        onClick={() => void del(c)}
                        disabled={deletingId === c.id}
                      >
                        Delete
                      </GhostBtn>
                    )}
                  </div>
                </div>
                {openId === c.id && (
                  <div className="mt-3" style={{ borderTop: "1px solid var(--border)", paddingTop: "0.75rem" }}>
                    <h3 className="section-title"><HeadingIcon icon="users" />{c.name}</h3>
                    <p className="text-sm muted" style={{ margin: "0.25rem 0" }}>
                      {c.phone || "No phone"}{c.email ? ` · ${c.email}` : ""}{c.address ? ` · ${c.address}` : ""}
                    </p>
                    {c.notes && <p className="text-sm" style={{ margin: "0.25rem 0" }}>{c.notes}</p>}
                    <h4 className="mt-3" style={{ marginBottom: "0.5rem" }}>Their jobs ({c.jobCount})</h4>
                    {(jobs.data?.jobs ?? []).filter((j) => j.customerId === c.id).length === 0 ? (
                      <p className="text-sm muted">No jobs yet for this customer.</p>
                    ) : (
                      <ul className="list">
                        {(jobs.data?.jobs ?? []).filter((j) => j.customerId === c.id).map((j) => (
                          <li key={j.id}>
                            <button
                              type="button"
                              onClick={() => router.push(`/jobs/${j.id}`)}
                              aria-label={`Open job ${j.title}`}
                              style={{ display: "block", width: "100%", minHeight: 52, textAlign: "left", background: "var(--surface-2, transparent)", border: "1px solid var(--border)", borderRadius: 12, padding: "0.75rem", color: "inherit", cursor: "pointer" }}
                            >
                              <span className="row-between">
                                <strong style={{ overflowWrap: "anywhere" }}>{j.title}</strong>
                                <StatusChip status={j.status} />
                              </span>
                              <span className="text-sm muted" style={{ display: "block", marginTop: "0.25rem" }}>
                                {j.archived ? "Archived · " : ""}{role === "office" ? `Quote ${money(j.quoteCents)} · ` : ""}Tap to open &amp; edit this job ›
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="mt-3 row-wrap">
                      <PrimaryBtn onClick={() => router.push(`/jobs?customer=${c.id}&new=1`)}>
                        + New job for this customer
                      </PrimaryBtn>
                      <GhostBtn onClick={() => { setError(null); setNotice(null); setShowForm(false); setEditing(c); }}>
                        Edit customer details
                      </GhostBtn>
                    </div>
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

function CustomerForm({
  initial,
  capture,
  onDone,
  onQueued,
}: {
  initial: Customer | null;
  capture: CaptureFn;
  onDone: () => void;
  onQueued: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [phone, setPhone] = useState(initial?.phone ?? "");
  const [email, setEmail] = useState(initial?.email ?? "");
  const [address, setAddress] = useState(initial?.address ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!name.trim()) {
      setError("The customer needs a name.");
      return;
    }
    setError(null);
    if (!initial && typeof navigator !== "undefined" && !navigator.onLine) {
      setBusy(true);
      await capture("customer", {
        clientRef: newClientId(),
        name: name.trim(),
        phone: phone.trim(),
        email: email.trim(),
        address: address.trim(),
        notes: notes.trim(),
      });
      setBusy(false);
      onQueued();
      return;
    }
    setBusy(true);
    try {
      const result = await saveCustomer({
        id: initial?.id ?? null,
        name,
        phone,
        email,
        address,
        notes,
      });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onDone();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <h3 className="section-title">{initial ? `Edit ${initial.name}` : "New customer"}</h3>
      <form
        className="mt-2 form-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div>
          <label className="label" htmlFor="cust-name">Name</label>
          <input id="cust-name" className="input" maxLength={120} required value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="grid-2">
          <div>
            <label className="label" htmlFor="cust-phone">Phone</label>
            <input id="cust-phone" className="input" type="tel" maxLength={40} value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="cust-email">Email</label>
            <input id="cust-email" className="input" type="email" maxLength={120} value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="cust-address">Address</label>
          <input id="cust-address" className="input" maxLength={300} value={address} onChange={(e) => setAddress(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="cust-notes">Notes</label>
          <textarea id="cust-notes" className="input" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <ErrBox error={error} />
        <div className="row-wrap">
          <PrimaryBtn submit ariaLabel="Save customer" disabled={busy}>
            {busy ? "Saving…" : "Save customer"}
          </PrimaryBtn>
          <GhostBtn onClick={onDone}>Cancel</GhostBtn>
        </div>
        {!initial && (
          <p className="text-xs muted">
            No signal? Save anyway — the customer stays on this phone and syncs later, and you
            can start a job for them right away from the Jobs tab.
          </p>
        )}
      </form>
    </Card>
  );
}

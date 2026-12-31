// Prices tab — versioned price book, ported from the v2 client
// (App.tsx PricesView). Saving makes a NEW version — quotes already
// built from an older version keep their original prices. Office
// only: the page redirects field logins, the tab is hidden for them,
// and getPriceBook zeroes prices for field accounts.
"use client";

import { useState } from "react";
import { createPriceBookVersion, getPriceBook } from "@/lib/actions/prices";
import { getState } from "@/lib/actions/state";
import { useLoad } from "@/components/outbox-context";
import { Card, ErrBox, GhostBtn, PrimaryBtn, Section } from "@/components/ui";
import { errText, parseDollars } from "@/lib/helpers";
import { HeadingIcon } from "@/components/heading-icon";

type PriceRow = { description: string; unit: string; price: string; kind: "labor" | "material" | "other" };

export function PricesView() {
  const stateLoad = useLoad(() => getState());
  const role = stateLoad.data?.role ?? "field";
  const book = useLoad(() => getPriceBook());
  const [rows, setRows] = useState<PriceRow[] | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const activeVersion = book.data?.versions.find((v) => v.isActive);
  const editorRows: PriceRow[] =
    rows ??
    (book.data?.activeItems ?? []).map((i) => ({
      description: i.description,
      unit: i.unit,
      price: (i.unitPriceCents / 100).toFixed(2),
      kind: i.kind,
    }));

  const save = async () => {
    if (!editorRows.some((r) => r.description.trim())) {
      setError("Add at least one price first — tap + Add your first price.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await createPriceBookVersion({
        name,
        items: editorRows
          .filter((r) => r.description.trim())
          .map((r) => ({
            description: r.description,
            unit: r.unit || "each",
            unitPriceCents: parseDollars(r.price) ?? 0,
            kind: r.kind,
          })),
      });
      void book.reload();
      setRows(null);
      setName("");
      setNotice(`Saved as price book v${r.version} — it's now the active version for new quotes.`);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const setRow = (idx: number, patch: Partial<PriceRow>) => {
    setRows(editorRows.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  return (
    <div>
      <h2 className="page-title" style={{ marginTop: "1rem" }}><HeadingIcon icon="tag" />Price book</h2>
      <p className="page-subtitle">
        Your standard prices, set once. Saving makes a <strong>new version</strong> — quotes
        already built from an older version keep their original prices.
      </p>
      {book.loading || stateLoad.loading ? (
        <p className="center muted" style={{ padding: "2rem 0" }}>Loading price book…</p>
      ) : book.error ? (
        <div className="center" style={{ padding: "2rem 0" }}>
          <p className="error">Price book didn&apos;t load.</p>
          <div className="mt-3">
            <GhostBtn onClick={() => void book.reload()}>Try again</GhostBtn>
          </div>
        </div>
      ) : role !== "office" ? (
        <Card>
          <p className="text-sm muted">
            Prices are set by the office. On a job, pick price-book items by name and the
            office reviews them — no prices to worry about in the field.
          </p>
        </Card>
      ) : (
        <>
          {notice && <p className="notice" role="status">{notice}</p>}
          <Card>
            <p className="section-title" style={{ fontSize: "1rem" }}>
              {activeVersion ? `Editing from v${activeVersion.version} (${activeVersion.name})` : "Your first price book"}
            </p>
            {editorRows.length === 0 && (
              <p className="mt-2 text-sm muted">No prices yet. Tap “+ Add row” and put in your first one — labor per hour is a good start.</p>
            )}
            <ul className="list">
              {editorRows.map((r, idx) => (
                <li key={idx} className="price-row">
                  <div>
                    <label className="label" htmlFor={`pb-desc-${idx}`}>Item</label>
                    <input id={`pb-desc-${idx}`} className="input" maxLength={300} value={r.description} onChange={(e) => setRow(idx, { description: e.target.value })} placeholder="Labor — per hour" />
                  </div>
                  <div>
                    <label className="label" htmlFor={`pb-unit-${idx}`}>Unit</label>
                    <input id={`pb-unit-${idx}`} className="input" maxLength={30} value={r.unit} onChange={(e) => setRow(idx, { unit: e.target.value })} placeholder="hr" />
                  </div>
                  <div>
                    <label className="label" htmlFor={`pb-price-${idx}`}>Price ($)</label>
                    <input id={`pb-price-${idx}`} className="input" inputMode="decimal" value={r.price} onChange={(e) => setRow(idx, { price: e.target.value })} placeholder="0.00" />
                  </div>
                  <div>
                    <label className="label" htmlFor={`pb-kind-${idx}`}>Type</label>
                    <select id={`pb-kind-${idx}`} className="input" value={r.kind} onChange={(e) => setRow(idx, { kind: e.target.value as PriceRow["kind"] })}>
                      <option value="labor">Labor</option>
                      <option value="material">Material</option>
                      <option value="other">Other</option>
                    </select>
                  </div>
                  <GhostBtn ariaLabel={`Remove price book row ${idx + 1}`} onClick={() => setRows(editorRows.filter((_, i) => i !== idx))}>
                    ✕
                  </GhostBtn>
                </li>
              ))}
            </ul>
            <div className="mt-3 row-wrap">
              {editorRows.length === 0 ? (
                <PrimaryBtn onClick={() => setRows([{ description: "", unit: "each", price: "", kind: "labor" }])}>
                  + Add your first price
                </PrimaryBtn>
              ) : (
                <GhostBtn onClick={() => setRows([...editorRows, { description: "", unit: "each", price: "", kind: "labor" }])}>
                  + Add row
                </GhostBtn>
              )}
            </div>
            <div className="mt-3">
              <label className="label" htmlFor="pb-name">Version name (optional)</label>
              <input id="pb-name" className="input" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="Fall 2026 prices" />
            </div>
            <ErrBox error={error} />
            <div className="mt-3">
              <PrimaryBtn ariaLabel="Save as new price book version" disabled={busy} onClick={() => void save()}>
                {busy ? "Saving…" : "Save as new version"}
              </PrimaryBtn>
            </div>
          </Card>

          {(book.data?.versions.length ?? 0) > 0 && (
            <Section title="Versions">
              <ul className="list">
                {(book.data?.versions ?? []).map((v) => (
                  <li key={v.id}>
                    <Card className="row-between-center" style={{ padding: "0.5rem 0.75rem" }}>
                      <p className="text-sm" style={{ margin: 0 }}>
                        <strong>v{v.version}</strong> · {v.name}
                      </p>
                      {v.isActive ? (
                        <span className="pill-accent btn-metal-accent">Active</span>
                      ) : (
                        <span className="text-xs muted">{new Date(v.createdAt).toLocaleDateString()}</span>
                      )}
                    </Card>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      )}
    </div>
  );
}

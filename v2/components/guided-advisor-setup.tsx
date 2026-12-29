// Guided Advisor setup (Rob, Dec 29, 2026) — business type/trades,
// service area/ZIP, internal material markup slider, example estimate
// preview. Office only. Markup never shows to field or customers;
// suggested prices are flagged estimates, not live supplier prices.
"use client";

import { useEffect, useMemo, useState } from "react";
import {
  getGuidedAdvisorSetup,
  saveGuidedAdvisorSetup,
} from "@/lib/actions/advisor";
import {
  BUSINESS_TYPES,
  LOCATION_CAVEAT,
  buildExampleEstimate,
} from "@/lib/advisor/guided-setup";
import { Card, ErrBox, PrimaryBtn } from "@/components/ui";
import { errText, money } from "@/lib/helpers";

export function GuidedAdvisorSetup({
  onDone,
  compact = false,
}: {
  onDone?: () => void;
  compact?: boolean;
}) {
  const [types, setTypes] = useState<string[]>([]);
  const [otherTrade, setOtherTrade] = useState("");
  const [serviceArea, setServiceArea] = useState("");
  const [serviceZip, setServiceZip] = useState("");
  const [markup, setMarkup] = useState(20);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    getGuidedAdvisorSetup()
      .then((r) => {
        if (!live) return;
        setTypes(r.businessTypes);
        setServiceArea(r.serviceArea);
        setServiceZip(r.serviceZip);
        setMarkup(r.markupPercent);
        setLoaded(true);
      })
      .catch(() => {
        if (live) setLoaded(true);
      });
    return () => {
      live = false;
    };
  }, []);

  const example = useMemo(
    () => buildExampleEstimate(types, markup),
    [types, markup],
  );

  const toggle = (id: string) =>
    setTypes((prev) =>
      prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id],
    );

  const save = async () => {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      const r = await saveGuidedAdvisorSetup({
        businessTypes: types,
        otherTrade,
        serviceArea,
        serviceZip,
        markupPercent: markup,
      });
      setSaved(
        r.seeded > 0
          ? `Saved. ${r.seeded} starter price-book item${r.seeded === 1 ? "" : "s"} added — edit prices anytime in Prices.`
          : "Saved. Your price book already had those starter items — nothing overwritten.",
      );
      onDone?.();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <h2
        className={compact ? "section-title" : "center"}
        style={
          compact
            ? { fontSize: "1.05rem" }
            : { fontSize: "1.3rem", margin: 0, lineHeight: 1.3, fontWeight: 700 }
        }
      >
        Set up your Advisor
      </h2>
      <p className={`mt-1 text-sm muted ${compact ? "" : "center"}`}>
        Tell it what you do and where. It drafts estimates from your
        price book first, then flagged suggestions — office approves
        every price before a customer sees it.
      </p>

      <p className="mt-3 text-sm" style={{ fontWeight: 700, marginBottom: "0.4rem" }}>
        1. What kind of business?
      </p>
      <div className="row-wrap" role="group" aria-label="Business types">
        {BUSINESS_TYPES.map((t) => (
          <button
            key={t.id}
            type="button"
            className="filter-btn"
            aria-pressed={types.includes(t.id)}
            onClick={() => toggle(t.id)}
            style={{ minHeight: "48px" }}
          >
            {t.label}
          </button>
        ))}
      </div>
      {types.includes("other") && (
        <div className="mt-2">
          <label className="label" htmlFor="guided-other">Other trade</label>
          <input
            id="guided-other"
            className="input"
            maxLength={80}
            value={otherTrade}
            onChange={(e) => setOtherTrade(e.target.value)}
            placeholder="e.g. Fencing"
          />
        </div>
      )}
      <p className="mt-1 text-xs muted">
        Picks seed your starter price book. Existing prices are never overwritten.
      </p>

      <p className="mt-3 text-sm" style={{ fontWeight: 700, marginBottom: "0.4rem" }}>
        2. Where do you work?
      </p>
      <div className="grid-2">
        <div>
          <label className="label" htmlFor="guided-area">Service area</label>
          <input
            id="guided-area"
            className="input"
            maxLength={120}
            value={serviceArea}
            onChange={(e) => setServiceArea(e.target.value)}
            placeholder="e.g. Kansas City, MO"
            autoComplete="address-level2"
          />
        </div>
        <div>
          <label className="label" htmlFor="guided-zip">ZIP (optional)</label>
          <input
            id="guided-zip"
            className="input"
            maxLength={10}
            inputMode="numeric"
            value={serviceZip}
            onChange={(e) => setServiceZip(e.target.value)}
            placeholder="64106"
            autoComplete="postal-code"
          />
        </div>
      </div>
      <p className="mt-1 text-xs muted">{LOCATION_CAVEAT}</p>

      <p className="mt-3 text-sm" style={{ fontWeight: 700, marginBottom: "0.4rem" }}>
        3. Material markup: {markup}%
      </p>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={Math.min(markup, 100)}
        aria-label="Material markup percent"
        onChange={(e) => setMarkup(Number(e.target.value))}
        style={{ width: "100%", minHeight: "48px" }}
      />
      <p className="text-xs muted" style={{ marginTop: 0 }}>
        Internal only — customers and field never see this. It folds
        into suggested material prices; your price-book prices are
        already customer prices and are never marked up again. Markup
        is not margin: $100 materials at 20% markup bills $120.
      </p>

      <p className="mt-3 text-sm" style={{ fontWeight: 700, marginBottom: "0.4rem" }}>
        Example estimate preview
      </p>
      <ul className="list">
        {example.lines.map((line, i) => (
          <li key={i} className="text-sm">
            <span style={{ display: "flex", justifyContent: "space-between", gap: "1rem" }}>
              <span>
                {line.description}{" "}
                <span className="muted">× {line.qty} {line.unit}</span>
              </span>
              <strong>{money(line.qty * line.unitPriceCents)}</strong>
            </span>
            <span className="text-xs muted" style={{ display: "block" }}>
              {line.flagged}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-sm" style={{ display: "flex", justifyContent: "space-between" }}>
        <span>Example total</span>
        <strong>{money(example.totalCents)}</strong>
      </p>
      <p className="text-xs muted">
        Example only — real estimates use your price book, your past
        approved work, then flagged suggestions for your area.
      </p>

      <ErrBox error={error} />
      {saved && (
        <p className="notice" role="status">{saved}</p>
      )}
      <div className="mt-3">
        <PrimaryBtn
          ariaLabel="Save guided Advisor setup"
          disabled={busy || !loaded}
          onClick={() => void save()}
        >
          {busy ? "Saving…" : onDone ? "Save and continue" : "Save Advisor setup"}
        </PrimaryBtn>
      </div>
    </Card>
  );
}

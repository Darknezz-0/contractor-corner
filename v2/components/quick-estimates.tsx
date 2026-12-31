// Quick Estimate screens (Rob, Dec 28, 2026): estimate-first for
// office AND field. Start with photos / talk / type; customer details
// optional; convert to a customer + job when they say yes.
"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  addQuickPhoto,
  addQuickVoiceNote,
  approveQuickLineItems,
  convertQuickEstimate,
  createQuickEstimate,
  deleteQuickLineItem,
  discardQuickEstimate,
  getQuickEstimate,
  listQuickEstimates,
  saveQuickLineItem,
  updateQuickEstimate,
} from "@/lib/actions/quick-estimates";
import { listCustomers } from "@/lib/actions/customers";
import { MicButton, appendDictated } from "@/components/dictate";
import { useLoad } from "@/components/outbox-context";
import { Card, ErrBox, GhostBtn, PrimaryBtn } from "@/components/ui";
import { errText, fileToResizedBase64, money, parseDollars } from "@/lib/helpers";
import { QUICK_ESTIMATE_FREE_NOTE } from "@/lib/quick-estimate-core";
import { HeadingIcon } from "@/components/heading-icon";

export function QuickEstimatesView() {
  const router = useRouter();
  const list = useLoad(() => listQuickEstimates());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await createQuickEstimate({
        customerName: "",
        customerPhone: "",
        address: "",
        title: "",
        description: "",
      });
      if (!r.ok || r.id == null) {
        setError(r.error ?? "Couldn't start the estimate. Please try again.");
        return;
      }
      router.push(`/estimates/${r.id}`);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="page-head">
        <h2 className="page-title"><HeadingIcon icon="calculator" />Quick estimates</h2>
        <PrimaryBtn onClick={() => void start()} disabled={busy}>
          {busy ? "Starting…" : "+ New quick estimate"}
        </PrimaryBtn>
      </div>
      <p className="page-subtitle">
        Price the work where you stand — photos, talk, or type. No customer or
        job needed first. {QUICK_ESTIMATE_FREE_NOTE}
      </p>
      <ErrBox error={error} />
      {list.loading ? (
        <p className="center muted" style={{ padding: "2rem 0" }}>
          Loading estimates…
        </p>
      ) : list.error ? (
        <div className="center" style={{ padding: "2rem 0" }}>
          <p className="error">Estimates didn&apos;t load.</p>
          <div className="mt-3">
            <GhostBtn onClick={() => void list.reload()}>Try again</GhostBtn>
          </div>
        </div>
      ) : (list.data?.estimates.length ?? 0) === 0 ? (
        <Card className="center">
          <p
            className="font-display"
            style={{ fontSize: "1.25rem", fontWeight: 600, margin: 0 }}
          >
            No open quick estimates
          </p>
          <p className="mt-1 text-sm muted">
            Start with a photo or just talk through the work. Add the customer
            later, when they say yes.
          </p>
          <div className="mt-3">
            <PrimaryBtn onClick={() => void start()} disabled={busy}>
              {busy ? "Starting…" : "+ New quick estimate"}
            </PrimaryBtn>
          </div>
        </Card>
      ) : (
        <ul className="list">
          {list.data?.estimates.map((e) => (
            <li key={e.id}>
              <Card>
                <button
                  type="button"
                  onClick={() => router.push(`/estimates/${e.id}`)}
                  aria-label={`Open quick estimate ${e.title || e.customerName || e.id}`}
                  style={{
                    display: "block",
                    width: "100%",
                    textAlign: "left",
                    background: "none",
                    border: "none",
                    padding: 0,
                    color: "inherit",
                    cursor: "pointer",
                  }}
                >
                  <div className="row-between">
                    <p
                      className="font-display"
                      style={{
                        fontSize: "1.25rem",
                        lineHeight: "1.5rem",
                        fontWeight: 600,
                        margin: 0,
                        flex: 1,
                        minWidth: 0,
                        overflowWrap: "anywhere",
                      }}
                    >
                      {e.title || e.customerName || "Quick estimate"}
                    </p>
                    <span className="money-amt" style={{ fontWeight: 700 }}>
                      {money(e.totalCents)}
                    </span>
                  </div>
                  <p className="mt-1 text-sm muted" style={{ margin: "0.125rem 0 0" }}>
                    {[e.customerName, e.address, `by ${e.creatorName}`]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  <p className="mt-1 text-sm" style={{ margin: "0.125rem 0 0" }}>
                    {e.lineCount} line{e.lineCount === 1 ? "" : "s"}
                    {e.draftCount > 0 && (
                      <span className="warn-text" style={{ fontWeight: 600 }}>
                        {" "}
                        · {e.draftCount} draft{e.draftCount === 1 ? "" : "s"} to
                        approve
                      </span>
                    )}
                  </p>
                  <span className="open-row-hint">Open estimate ›</span>
                </button>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type Detail = Awaited<ReturnType<typeof getQuickEstimate>>;

export function QuickEstimateDetail({ id }: { id: number }) {
  const router = useRouter();
  const load = useLoad(() => getQuickEstimate({ quickEstimateId: id }));
  const customers = useLoad(() => listCustomers());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const noteRef = useRef("");
  const [details, setDetails] = useState<null | {
    customerName: string;
    customerPhone: string;
    address: string;
    title: string;
    description: string;
  }>(null);
  const [lineForm, setLineForm] = useState<null | {
    id: number | null;
    description: string;
    qty: string;
    price: string;
    kind: "labor" | "material" | "other";
  }>(null);
  const [customerPick, setCustomerPick] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);
  const cameraRef = useRef<HTMLInputElement | null>(null);

  const data: Detail | null = load.data;
  const d =
    details ??
    (data
      ? {
          customerName: data.estimate.customerName,
          customerPhone: data.estimate.customerPhone,
          address: data.estimate.address,
          title: data.estimate.title,
          description: data.estimate.description,
        }
      : null);

  const run = async (key: string, fn: () => Promise<string | null>) => {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      const msg = await fn();
      if (msg) setNotice(msg);
      await load.reload();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(null);
    }
  };

  if (load.loading) {
    return (
      <p className="center muted" style={{ padding: "2.5rem 0" }}>
        Loading estimate…
      </p>
    );
  }
  if (load.error || !data || !d) {
    return (
      <div className="center" style={{ padding: "2.5rem 0" }}>
        <p className="error">That quick estimate couldn&apos;t be loaded.</p>
        <div className="mt-3">
          <GhostBtn onClick={() => router.push("/estimates")}>
            Back to estimates
          </GhostBtn>
        </div>
      </div>
    );
  }

  const isDraft = data.estimate.status === "draft";
  const office = data.role === "office";
  const draftLines = data.lineItems.filter((i) => i.status === "draft");

  const saveDetails = () =>
    run("details", async () => {
      await updateQuickEstimate({ quickEstimateId: id, ...d });
      setDetails(null);
      return "Details saved.";
    });

  const addNote = () =>
    run("note", async () => {
      const transcript = noteRef.current.trim() || note.trim();
      if (!transcript) throw new Error("Talk or type the work first.");
      const r = await addQuickVoiceNote({ quickEstimateId: id, transcript });
      setNote("");
      noteRef.current = "";
      const parts: string[] = [];
      if (r.draftsCreated > 0)
        parts.push(
          `${r.draftsCreated} draft line${r.draftsCreated === 1 ? "" : "s"} added for office approval.`,
        );
      if (r.aiNote) parts.push(r.aiNote);
      if (r.questions.length > 0)
        parts.push(`Worth checking: ${r.questions.join(" ")}`);
      return parts.join(" ") || "Note saved.";
    });

  const addPhotos = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    await run("photo", async () => {
      for (const file of Array.from(files).slice(0, 8)) {
        const { dataBase64, mimeType } = await fileToResizedBase64(file);
        await addQuickPhoto({
          quickEstimateId: id,
          caption: "",
          dataBase64,
          mimeType,
        });
      }
      return "Photo added. Now talk through the work and the Advisor will draft from both.";
    });
    if (fileRef.current) fileRef.current.value = "";
    if (cameraRef.current) cameraRef.current.value = "";
  };

  const saveLine = () =>
    run("line", async () => {
      if (!lineForm) return null;
      const qty = Number(lineForm.qty);
      const cents = parseDollars(lineForm.price);
      if (!lineForm.description.trim())
        throw new Error("Describe the line item.");
      if (!Number.isFinite(qty) || qty <= 0)
        throw new Error("Quantity needs to be more than zero.");
      if (cents == null) throw new Error("Enter a price like 125 or 125.50.");
      await saveQuickLineItem({
        id: lineForm.id,
        quickEstimateId: id,
        description: lineForm.description,
        qty,
        unitPriceCents: cents,
        kind: lineForm.kind,
      });
      setLineForm(null);
      return "Line saved as a draft for office approval.";
    });

  const convert = () =>
    run("convert", async () => {
      const r = await convertQuickEstimate({
        quickEstimateId: id,
        customerId: customerPick ? Number(customerPick) : null,
        customerName: d.customerName,
        customerPhone: d.customerPhone,
        address: d.address,
        title: d.title,
      });
      if (!r.ok || r.jobId == null) throw new Error(r.error ?? "Couldn't convert.");
      router.push(`/jobs/${r.jobId}?section=estimate`);
      return "Converted to a job.";
    });

  const discard = () => {
    if (!window.confirm("Discard this quick estimate? Its lines, notes, and photos will be removed.")) return;
    void run("discard", async () => {
      await discardQuickEstimate({ quickEstimateId: id });
      router.push("/estimates");
      return "Discarded.";
    });
  };

  return (
    <div>
      <div className="page-head">
        <h2 className="page-title">
          <HeadingIcon icon="calculator" />
          {data.estimate.title || data.estimate.customerName || "Quick estimate"}
        </h2>
        <GhostBtn onClick={() => router.push("/estimates")}>All estimates</GhostBtn>
      </div>
      <p className="page-subtitle">
        Started by {data.estimate.creatorName}. Draft prices are yours to set —
        the office approves before anything goes to a customer.{" "}
        {QUICK_ESTIMATE_FREE_NOTE}
      </p>
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      <ErrBox error={error} />

      {!isDraft && (
        <Card className="center">
          <p className="text-sm" style={{ margin: 0 }}>
            {data.estimate.status === "converted"
              ? "This estimate became a job."
              : "This estimate was discarded."}
          </p>
          {data.estimate.convertedJobId != null && (
            <div className="mt-2">
              <PrimaryBtn
                onClick={() =>
                  router.push(`/jobs/${data.estimate.convertedJobId}?section=estimate`)
                }
              >
                Open the job
              </PrimaryBtn>
            </div>
          )}
        </Card>
      )}

      {isDraft && (
        <>
          <Card>
            <p className="section-title"><HeadingIcon icon="camera" />1. Photos &amp; talk</p>
            <p className="text-xs muted">
              Tap a button below to add photos, then talk through the work —
              the Advisor drafts the lines from both. Prices come only from
              what you say or your price book, never invented.
            </p>
            <div className="mt-2 btn-stack">
              <PrimaryBtn
                onClick={() => cameraRef.current?.click()}
                disabled={busy === "photo"}
              >
                {busy === "photo" ? "Adding…" : "📷 Take a photo"}
              </PrimaryBtn>
              <GhostBtn
                onClick={() => fileRef.current?.click()}
                disabled={busy === "photo"}
              >
                🖼 Choose photos from gallery
              </GhostBtn>
              {/* Camera: capture opens the rear camera on Android.
                  Gallery: no capture, multiple picks allowed. */}
              <input
                ref={cameraRef}
                type="file"
                accept="image/*"
                capture="environment"
                hidden
                aria-label="Take a photo for this estimate"
                onChange={(e) => void addPhotos(e.target.files)}
              />
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                aria-label="Choose estimate photos from gallery"
                onChange={(e) => void addPhotos(e.target.files)}
              />
            </div>
            {data.photos.length > 0 && (
              <div className="mt-2 row-wrap">
                {data.photos.map((p) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    key={p.id}
                    src={p.url}
                    alt={p.caption || "Estimate photo"}
                    style={{
                      width: 96,
                      height: 96,
                      objectFit: "cover",
                      borderRadius: 12,
                    }}
                  />
                ))}
              </div>
            )}
            <div className="mt-3 form-stack">
              <label className="label" htmlFor="qe-note">
                Talk or type the work
              </label>
              <textarea
                id="qe-note"
                className="input"
                rows={3}
                maxLength={5000}
                value={note}
                onChange={(e) => {
                  setNote(e.target.value);
                  noteRef.current = e.target.value;
                }}
                placeholder="Replace the bathroom fan, two hours labor at 95 an hour, fan unit 140…"
              />
              <div className="row-wrap">
                <MicButton
                  label="Dictate"
                  onAppend={(chunk) => {
                    noteRef.current = appendDictated(noteRef.current, chunk);
                    setNote(noteRef.current);
                  }}
                />
                <PrimaryBtn onClick={() => void addNote()} disabled={busy === "note"}>
                  {busy === "note" ? "Drafting…" : "Draft estimate lines"}
                </PrimaryBtn>
              </div>
            </div>
            {data.voiceNotes.length > 0 && (
              <ul className="list mt-2">
                {data.voiceNotes.map((n) => (
                  <li key={n.id} className="text-sm muted">
                    {n.memberName}: {n.transcript}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <div className="row-between">
              <p className="section-title"><HeadingIcon icon="list" />2. Lines</p>
              <span className="money-amt" style={{ fontWeight: 700 }}>
                {money(data.totalCents)}
              </span>
            </div>
            {data.lineItems.length === 0 ? (
              <p className="text-sm muted">
                No lines yet. Talk it through above, or add a line by hand.
              </p>
            ) : (
              <ul className="list">
                {data.lineItems.map((i) => (
                  <li key={i.id}>
                    <div className="row-between">
                      <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
                        {i.description}
                        <span className="muted">
                          {" "}
                          · {i.qty} × {money(i.unitPriceCents)}
                          {i.status === "draft" ? " · draft" : " · approved"}
                          {i.unitPriceCents === 0 ? " · needs a price" : ""}
                          {i.source === "suggested" && i.suggestedLowCents != null && i.suggestedHighCents != null
                            ? ` · suggested ${money(i.suggestedLowCents)}–${money(i.suggestedHighCents)} (${i.priceConfidence ?? "low"} confidence) — office check`
                            : ""}
                          {i.source === "history" ? " · from your past work — office check" : ""}
                          {i.source === "price_book" ? " · from the price book" : ""}
                          {i.source === "voice_draft" ? " · drafted from a field note" : ""}
                          {i.priceBasis ? ` · ${i.priceBasis}` : ""}
                        </span>
                      </span>
                      <strong className="money-amt">
                        {money(Math.round(i.qty * i.unitPriceCents))}
                      </strong>
                    </div>
                    <div className="mt-1 row-wrap">
                      <GhostBtn
                        ariaLabel={`Edit line ${i.description}`}
                        onClick={() =>
                          setLineForm({
                            id: i.id,
                            description: i.description,
                            qty: String(i.qty),
                            price: (i.unitPriceCents / 100).toFixed(2),
                            kind: i.kind,
                          })
                        }
                      >
                        Edit
                      </GhostBtn>
                      {office && i.status === "draft" && (
                        <GhostBtn
                          ariaLabel={`Approve line ${i.description}`}
                          disabled={busy === "approve"}
                          onClick={() =>
                            void run("approve", async () => {
                              await approveQuickLineItems({
                                quickEstimateId: id,
                                lineItemId: i.id,
                              });
                              return "Line approved.";
                            })
                          }
                        >
                          Approve
                        </GhostBtn>
                      )}
                      <GhostBtn
                        ariaLabel={`Remove line ${i.description}`}
                        disabled={busy === "line"}
                        onClick={() =>
                          void run("line", async () => {
                            await deleteQuickLineItem({
                              quickEstimateId: id,
                              lineItemId: i.id,
                            });
                            return "Line removed.";
                          })
                        }
                      >
                        Remove
                      </GhostBtn>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {office && draftLines.length > 1 && (
              <div className="mt-2">
                <PrimaryBtn
                  disabled={busy === "approve"}
                  onClick={() =>
                    void run("approve", async () => {
                      const r = await approveQuickLineItems({
                        quickEstimateId: id,
                        lineItemId: null,
                      });
                      return `${r.approved} lines approved.`;
                    })
                  }
                >
                  Approve all draft lines
                </PrimaryBtn>
              </div>
            )}
            {!office && draftLines.length > 0 && (
              <p className="text-xs muted">
                Draft lines wait for office approval before anything goes to the
                customer.
              </p>
            )}
            {lineForm ? (
              <form
                className="mt-3 form-stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  void saveLine();
                }}
              >
                <div>
                  <label className="label" htmlFor="qe-line-desc">
                    Description
                  </label>
                  <input
                    id="qe-line-desc"
                    className="input"
                    maxLength={300}
                    value={lineForm.description}
                    onChange={(e) =>
                      setLineForm({ ...lineForm, description: e.target.value })
                    }
                  />
                </div>
                <div className="grid-2">
                  <div>
                    <label className="label" htmlFor="qe-line-qty">
                      Qty
                    </label>
                    <input
                      id="qe-line-qty"
                      className="input"
                      inputMode="decimal"
                      value={lineForm.qty}
                      onChange={(e) =>
                        setLineForm({ ...lineForm, qty: e.target.value })
                      }
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="qe-line-price">
                      Price each ($)
                    </label>
                    <input
                      id="qe-line-price"
                      className="input"
                      inputMode="decimal"
                      value={lineForm.price}
                      onChange={(e) =>
                        setLineForm({ ...lineForm, price: e.target.value })
                      }
                    />
                  </div>
                </div>
                <div>
                  <label className="label" htmlFor="qe-line-kind">
                    Kind
                  </label>
                  <select
                    id="qe-line-kind"
                    className="input"
                    value={lineForm.kind}
                    onChange={(e) =>
                      setLineForm({
                        ...lineForm,
                        kind: e.target.value as "labor" | "material" | "other",
                      })
                    }
                  >
                    <option value="labor">Labor</option>
                    <option value="material">Material</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div className="row-wrap">
                  <PrimaryBtn submit disabled={busy === "line"}>
                    {busy === "line" ? "Saving…" : "Save line"}
                  </PrimaryBtn>
                  <GhostBtn onClick={() => setLineForm(null)}>Cancel</GhostBtn>
                </div>
              </form>
            ) : (
              <div className="mt-2">
                <GhostBtn
                  onClick={() =>
                    setLineForm({
                      id: null,
                      description: "",
                      qty: "1",
                      price: "",
                      kind: "labor",
                    })
                  }
                >
                  + Add a line by hand
                </GhostBtn>
              </div>
            )}
          </Card>

          <Card>
            <p className="section-title"><HeadingIcon icon="users" />3. Customer (optional for now)</p>
            <div className="form-stack">
              <div className="grid-2">
                <div>
                  <label className="label" htmlFor="qe-name">
                    Customer name
                  </label>
                  <input
                    id="qe-name"
                    className="input"
                    maxLength={120}
                    value={d.customerName}
                    onChange={(e) =>
                      setDetails({ ...d, customerName: e.target.value })
                    }
                  />
                </div>
                <div>
                  <label className="label" htmlFor="qe-phone">
                    Phone
                  </label>
                  <input
                    id="qe-phone"
                    className="input"
                    maxLength={40}
                    value={d.customerPhone}
                    onChange={(e) =>
                      setDetails({ ...d, customerPhone: e.target.value })
                    }
                  />
                </div>
              </div>
              <div>
                <label className="label" htmlFor="qe-title">
                  Job title
                </label>
                <input
                  id="qe-title"
                  className="input"
                  maxLength={160}
                  value={d.title}
                  onChange={(e) => setDetails({ ...d, title: e.target.value })}
                  placeholder="Bathroom fan install"
                />
              </div>
              <div>
                <label className="label" htmlFor="qe-address">
                  Address
                </label>
                <input
                  id="qe-address"
                  className="input"
                  maxLength={300}
                  value={d.address}
                  onChange={(e) =>
                    setDetails({ ...d, address: e.target.value })
                  }
                />
              </div>
              <div>
                <label className="label" htmlFor="qe-desc">
                  Notes
                </label>
                <textarea
                  id="qe-desc"
                  className="input"
                  rows={2}
                  maxLength={2000}
                  value={d.description}
                  onChange={(e) =>
                    setDetails({ ...d, description: e.target.value })
                  }
                />
              </div>
              <div className="row-wrap">
                <GhostBtn
                  onClick={() => void saveDetails()}
                  disabled={busy === "details"}
                >
                  {busy === "details" ? "Saving…" : "Save details"}
                </GhostBtn>
              </div>
            </div>
          </Card>

          <Card>
            <p className="section-title"><HeadingIcon icon="check" />4. They said yes?</p>
            <p className="text-sm muted">
              Convert this into a customer + job. Lines, photos, and notes move
              over — nothing is lost. The job is assigned to{" "}
              {data.isCreator ? "you" : data.estimate.creatorName} and counts
              against the free job limit.
            </p>
            {(customers.data?.customers.length ?? 0) > 0 && (
              <div className="form-stack">
                <label className="label" htmlFor="qe-customer-pick">
                  Existing customer (optional)
                </label>
                <select
                  id="qe-customer-pick"
                  className="input"
                  value={customerPick}
                  onChange={(e) => setCustomerPick(e.target.value)}
                >
                  <option value="">New customer from the name above</option>
                  {customers.data?.customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.phone ? ` · ${c.phone}` : ""}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="mt-2 row-wrap">
              <PrimaryBtn onClick={() => void convert()} disabled={busy === "convert"}>
                {busy === "convert" ? "Converting…" : "Convert to job"}
              </PrimaryBtn>
              <GhostBtn onClick={discard} disabled={busy === "discard"}>
                Discard estimate
              </GhostBtn>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

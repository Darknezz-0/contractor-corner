// Public customer approval page (MyCo verdict #1, Jan 2, 2027).
// Token in the URL is the credential; only its hash is stored.
// No-store + no-referrer so the link never leaks through caches or
// referrers. Shows the frozen estimate only — never costs/notes.

import type { Metadata } from "next";
import { getApprovalByToken } from "@/lib/actions/outgoing";
import { ApproveForm } from "@/components/approve-form";
import { money } from "@/lib/helpers";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Review your estimate — FieldNDesk",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function ApprovePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const data = await getApprovalByToken(token).catch(() => null);

  return (
    <main style={{ maxWidth: "34rem", margin: "0 auto", padding: "1.25rem 1rem 3rem" }}>
      {!data ? (
        <div className="card">
          <p className="section-title" style={{ fontSize: "1.1rem" }}>This link isn&apos;t valid</p>
          <p className="mt-1 text-sm">
            It may have been turned off or mistyped. Ask the business to send you a
            fresh approval link.
          </p>
        </div>
      ) : (
        <>
          <p className="text-xs muted" style={{ margin: 0 }}>{data.businessName}</p>
          <h1 className="page-title" style={{ marginTop: "0.25rem" }}>
            Estimate {data.number}
          </h1>
          <p className="text-sm muted">
            {data.jobTitle}
            {data.customerName ? ` · prepared for ${data.customerName}` : ""}
          </p>

          <div className="card mt-3">
            <ul className="list" style={{ margin: 0 }}>
              {data.lines.map((l, i) => (
                <li key={i} className="row-between" style={{ padding: "0.45rem 0" }}>
                  <span className="text-sm">
                    {l.description}
                    {l.qty !== 1 ? <span className="muted"> × {l.qty}</span> : null}
                  </span>
                  <strong className="text-sm">{money(Math.round(l.qty * l.unitPriceCents))}</strong>
                </li>
              ))}
            </ul>
            <div
              className="row-between mt-2"
              style={{ borderTop: "2px solid var(--border)", paddingTop: "0.6rem" }}
            >
              <strong>Total</strong>
              <strong style={{ fontSize: "1.6rem" }}>{money(data.totalCents)}</strong>
            </div>
            {data.depositCents > 0 && (
              <p className="mt-1 text-sm">
                Deposit requested to hold your spot: <strong>{money(data.depositCents)}</strong>.
                Please pay {data.businessName} directly by cash, check, or the payment
                app you discussed — this page approves the estimate, it does not take
                payment.
              </p>
            )}
          </div>

          <div className="mt-3">
            {data.status === "pending" ? (
              <>
                <ApproveForm
                  token={token}
                  businessName={data.businessName}
                  totalCents={data.totalCents}
                  depositCents={data.depositCents}
                />
                <p className="mt-2 text-xs muted">
                  This link expires {data.expiresAt.slice(0, 10)}.
                </p>
              </>
            ) : data.status === "signed" ? (
              <div className="card card-accent-border">
                <p className="section-title" style={{ fontSize: "1.1rem" }}>✓ Already approved</p>
                <p className="mt-1 text-sm">
                  Signed{data.signedName ? ` by ${data.signedName}` : ""}
                  {data.signedAt ? ` on ${data.signedAt.slice(0, 10)}` : ""}.{" "}
                  {data.businessName} has your approval for {money(data.totalCents)}.
                  {data.depositCents > 0
                    ? ` If you haven't yet, please pay the ${money(data.depositCents)} deposit directly to ${data.businessName}.`
                    : ""}
                </p>
              </div>
            ) : (
              <div className="card">
                <p className="section-title" style={{ fontSize: "1.1rem" }}>
                  {data.status === "expired" ? "This link expired" : "This link was turned off"}
                </p>
                <p className="mt-1 text-sm">
                  Ask {data.businessName} to send you a fresh approval link.
                </p>
              </div>
            )}
          </div>
          <p className="mt-3 text-xs muted center">Powered by FieldNDesk</p>
        </>
      )}
    </main>
  );
}

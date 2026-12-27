import Link from "next/link";
import { LogoFull } from "@/components/ui";

// Public landing + pricing (Dec 25, 2026). Copy rules: assistant is
// "Advisor" (never an "AI" label), settled pricing only — free 4
// jobs/month, paid $49.99/mo or $499/yr, optional two-month free trial
// with no card. Only features that are actually built are claimed.
const wrap: React.CSSProperties = {
  maxWidth: 880,
  margin: "0 auto",
  padding: "28px 20px 56px",
  fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif",
  lineHeight: 1.55,
  color: "var(--text)",
};

export function PublicHeader() {
  return (
    <header
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        flexWrap: "wrap",
      }}
    >
      <Link href="/" aria-label="FieldNDesk home">
        <LogoFull className="auth-logo" />
      </Link>
      <nav style={{ display: "flex", gap: 16, alignItems: "center", fontWeight: 600 }}>
        <Link href="/pricing">Pricing</Link>
        <Link href="/help">Help</Link>
        <Link href="/sign-in">Sign in</Link>
      </nav>
    </header>
  );
}

export function PublicFooter() {
  return (
    <footer style={{ marginTop: 48, color: "var(--dim)", fontSize: 14 }}>
      <p>
        <Link href="/privacy">Privacy</Link> · <Link href="/terms">Terms</Link> ·{" "}
        <Link href="/disclaimer">Disclaimer</Link> · <Link href="/cookies">Cookies</Link> ·{" "}
        <Link href="/acceptable-use">Acceptable Use</Link> ·{" "}
        <Link href="/delete-account">Delete account</Link>
      </p>
      <p>
        Questions? Email <a href="mailto:support@fieldndesk.com">support@fieldndesk.com</a>
      </p>
    </footer>
  );
}

export function PricingCards() {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
        gap: 16,
        marginTop: 20,
      }}
    >
      <section className="card" aria-label="Free plan">
        <h3 style={{ marginTop: 0 }}>Free</h3>
        <p style={{ fontSize: 28, fontWeight: 700, margin: "8px 0" }}>
          $0
        </p>
        <ul>
          <li>4 jobs a month</li>
          <li>Estimates, invoices, and profit per job</li>
          <li>Job photos and notes</li>
          <li>Office and field views</li>
        </ul>
        <p>
          <Link href="/sign-up" className="btn-ghost" style={{ display: "inline-block", padding: "10px 18px", textDecoration: "none" }}>
            Start free
          </Link>
        </p>
      </section>
      <section className="card card-accent-border" aria-label="Paid plan">
        <h3 style={{ marginTop: 0 }}>Paid</h3>
        <p style={{ fontSize: 28, fontWeight: 700, margin: "8px 0" }}>
          $49.99<span style={{ fontSize: 16, fontWeight: 600 }}>/month</span>
        </p>
        <p style={{ marginTop: 0 }}>or $499/year billed annually</p>
        <ul>
          <li>Unlimited jobs — the monthly limit lifts</li>
          <li>Unlimited field seats, one flat price for the whole crew</li>
          <li>Everything in Free</li>
          <li>Optional two months free to start, no card needed</li>
        </ul>
        <p>
          <Link href="/sign-up" className="btn-accent" style={{ display: "inline-block", padding: "10px 18px", textDecoration: "none" }}>
            Try it free for two months
          </Link>
        </p>
        <p style={{ color: "var(--dim)", fontSize: 14 }}>
          The trial is opt-in. No card is asked for until you choose to pay, and if you
          don&apos;t, your account returns to the free plan with your records saved.
        </p>
      </section>
    </div>
  );
}

export function Landing() {
  return (
    <main style={wrap}>
      <PublicHeader />
      <h1 style={{ fontSize: 34, lineHeight: 1.15, margin: "36px 0 12px" }}>
        Office and field in one app for contractors.
      </h1>
      <p style={{ fontSize: 18, maxWidth: 640 }}>
        The office sees everything — jobs, estimates, invoices, money. The field sees
        their assigned jobs and unassigned crew jobs — photos and notes, never the
        money, and never a job assigned to someone else. Take a picture, talk
        through the work, and Advisor drafts the estimate for the office to approve.
      </p>
      <p style={{ display: "flex", gap: 12, flexWrap: "wrap", margin: "24px 0" }}>
        <Link href="/sign-up" className="btn-accent" style={{ display: "inline-block", padding: "12px 22px", textDecoration: "none" }}>
          Start free
        </Link>
        <Link href="/pricing" className="btn-ghost" style={{ display: "inline-block", padding: "12px 22px", textDecoration: "none" }}>
          See pricing
        </Link>
      </p>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
          gap: 16,
          marginTop: 32,
        }}
      >
        <section className="card">
          <h2 style={{ marginTop: 0, fontSize: 20 }}>Photo + talk estimates</h2>
          <p>
            Field crew snap photos and talk through the job. Advisor drafts the
            estimate, your price book fills in prices it recognizes, your spoken price
            always wins, and anything unpriced stays $0 for the office to set. Nothing
            goes to a customer until the office approves it.
          </p>
        </section>
        <section className="card">
          <h2 style={{ marginTop: 0, fontSize: 20 }}>Office sees money. Field doesn&apos;t.</h2>
          <p>
            Estimates, invoices, payments, and profit per job live on the office side.
            Assign a job to a crew member and only they see it on the field side.
            Unassigned jobs stay visible to the crew until the office assigns them.
            Either way: no prices, no totals, no money view anywhere.
          </p>
        </section>
        <section className="card">
          <h2 style={{ marginTop: 0, fontSize: 20 }}>One flat price, whole crew</h2>
          <p>
            Free for up to 4 jobs a month. Paid is $49.99 a month or $499 a year with
            unlimited field seats — no per-person fees as your crew grows.
          </p>
        </section>
      </div>

      <h2 style={{ marginTop: 44, fontSize: 26 }}>Pricing</h2>
      <PricingCards />
      <PublicFooter />
    </main>
  );
}

export function PricingPage() {
  return (
    <main style={wrap}>
      <PublicHeader />
      <h1 style={{ fontSize: 32, margin: "36px 0 12px" }}>FieldNDesk pricing</h1>
      <p style={{ fontSize: 17, maxWidth: 640 }}>
        Start free. Upgrade when the job limit gets in your way — one flat price covers
        the whole crew, with unlimited field seats.
      </p>
      <PricingCards />
      <section style={{ marginTop: 36, maxWidth: 640 }}>
        <h2 style={{ fontSize: 22 }}>How the free trial works</h2>
        <p>
          The two-month trial is optional and needs no card. You get the paid plan
          during the trial. When it ends, your account returns to the free plan
          automatically — no charge — unless you choose to subscribe. Your jobs and
          records stay saved either way.
        </p>
        <h2 style={{ fontSize: 22 }}>Questions</h2>
        <p>
          See the <Link href="/help">help center</Link> or email{" "}
          <a href="mailto:support@fieldndesk.com">support@fieldndesk.com</a>.
        </p>
      </section>
      <PublicFooter />
    </main>
  );
}

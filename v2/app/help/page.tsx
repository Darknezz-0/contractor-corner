import { HeadingIcon } from "@/components/heading-icon";
// Public help center (Dec 18, 2026): self-help first, human one tap
// away. Restyled Dec 26, 2026 to match the black/gold app pages.
const SECTIONS: { title: string; lines: string[] }[] = [
  {
    title: "Getting started",
    lines: [
      "Sign up, verify your email, then choose \u201CI own the business\u201D (owner/office) or \u201CI'm joining my crew\u201D (field, with the invite code from your office).",
      "Office sees everything: jobs, estimates, invoices, money. Field sees only their own jobs, photos and notes \u2014 never money.",
    ],
  },
  {
    title: "Free plan and trial",
    lines: [
      "Free: 4 jobs a month. Paid: $49.99/month or $499/year billed annually, unlimited field seats.",
      "The 2-month free trial is optional, no card needed. When it ends you return to the free plan automatically \u2014 no charge, your records stay saved.",
    ],
  },
  {
    title: "Estimates with Advisor",
    lines: [
      "Talk through the work and add photos; Advisor drafts the estimate. Your price book fills prices it recognizes, your spoken price always wins, and anything unpriced stays $0 for you to set. Office approves before anything goes to a customer.",
    ],
  },
  {
    title: "Invite your crew",
    lines: [
      "Setup \u2192 Team & invite code shows your invite code. Crew sign up, tap \u201CI'm joining my crew\u201D, and enter it.",
    ],
  },
  {
    title: "Password or sign-in trouble",
    lines: [
      "Use \u201CForgot password?\u201D on the sign-in page, or resend the confirmation email from the same page.",
    ],
  },
  {
    title: "Working offline",
    lines: [
      "Most of FieldNDesk needs a connection. If you lose signal, you'll see an offline note at the top of the screen. Captures you save on your phone \u2014 jobs, customers, photos and notes \u2014 stay on the phone and sync automatically when you're back online. Signing in, estimates, invoices and payments need a connection.",
    ],
  },
  {
    title: "Still stuck?",
    lines: [
      "Inside the app, tap the \u2630 menu, then Help & support, and use the support chat \u2014 quick answers first, and Talk to a person if it can't help. You'll get a ticket number right away and a reply the same business day.",
    ],
  },
];

export default function Page() {
  return (
    <main style={{ maxWidth: 760, margin: "0 auto", padding: "2rem 1rem 4rem" }}>
      <h1 className="page-title"><HeadingIcon icon="help" />FieldNDesk help</h1>
      <p className="page-subtitle">Plain answers, no jargon. Email: support@fieldndesk.com</p>
      {SECTIONS.map((s) => (
        <section key={s.title} className="section">
          <h2 className="section-title" style={{ fontSize: "1.25rem" }}><HeadingIcon title={s.title} />{s.title}</h2>
          <div className="card">
            {s.lines.map((line, i) => (
              <p key={i} className="text-sm" style={i === 0 ? { margin: 0 } : { margin: "0.5rem 0 0" }}>
                {line}
              </p>
            ))}
          </div>
        </section>
      ))}
    </main>
  );
}

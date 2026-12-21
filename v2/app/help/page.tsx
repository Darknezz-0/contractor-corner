// Public help center (Dec 18, 2026): self-help first, human one tap away.
const TEXT = `FIELDNDESK HELP

Getting started
- Sign up, verify your email, then choose "I'm setting up my business" (owner/office) or "I'm joining my crew" (field, with the invite code from your office).
- Office sees everything: jobs, estimates, invoices, money. Field sees only their own jobs, photos and notes — never money.

Free plan and trial
- Free: 4 jobs a month. Paid: $49.99/month or $499/year billed annually, unlimited field seats.
- The 2-month free trial is optional, no card needed. When it ends you return to the free plan automatically — no charge, your records stay saved.

Estimates with Advisor
- Talk through the work and add photos; Advisor drafts the estimate. Your price book fills prices it recognizes, your spoken price always wins, and anything unpriced stays $0 for you to set. Office approves before anything goes to a customer.

Invite your crew
- Setup shows your invite code. Crew sign up, tap "I'm joining my crew", and enter it.

Password or sign-in trouble
- Use "Forgot password" on the sign-in page, or resend the confirmation email from the same page.

Still stuck?
- Inside the app, open support and tap "Talk to a person". You'll get a ticket number right away and a reply the same business day. Email: support@fieldndesk.com`;
export default function Page() {
  return (
    <main style={{ maxWidth: 760, margin: "0 auto", padding: "40px 20px", fontFamily: "Arial, Helvetica, sans-serif", lineHeight: 1.6, whiteSpace: "pre-wrap" }}>
      {TEXT}
    </main>
  );
}

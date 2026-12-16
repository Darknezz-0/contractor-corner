# Field-N-Desk auth email templates

Status Dec 16, 2026: NOT applied. Supabase blocks email template
AND subject changes on free-tier projects using the default email
provider (Management API returns 400 entitlement_required,
auth.email_templates). Applying these needs custom SMTP first
(Resend, per plan) — which also fixes the sender: until then mail
comes from Supabase's default sender (noreply@mail.app.supabase.io
style) and says Supabase, no matter what the templates say.

Once Resend SMTP is configured in Supabase Auth settings, apply via
PATCH /v1/projects/cxlhiqwtibadnaglusfd/config/auth with the
mailer_subjects_* / mailer_templates_*_content fields below, and set
the SMTP sender name to "Field-N-Desk".

Note on links: {{ .ConfirmationURL }} uses the PKCE code flow, which
fails to auto-sign-in when the link opens in a different browser
than signup (callback now handles that gracefully). With custom
templates, prefer linking to
{{ .SiteURL }}/callback?token_hash={{ .TokenHash }}&type=signup
(type=recovery / magiclink / email_change / invite) — verifyOtp
needs no verifier cookie and works cross-browser. The callback
route already supports token_hash.

## Subjects
- confirmation: Confirm your email for Field-N-Desk
- recovery: Reset your Field-N-Desk password
- magic_link: Your Field-N-Desk sign-in link
- email_change: Confirm your new email for Field-N-Desk
- invite: You're invited to Field-N-Desk

## Body wrapper (all templates)
Field-N-Desk wordmark (red -N-), tagline PLAN • ESTIMATE • INVOICE
• GROW, heading, one plain sentence, red #d90429 button, small
"ignore this email" note. No "Supabase", no "AI" wording.

- confirmation: "Welcome to Field-N-Desk" / "Tap the button below
  to confirm your email address and finish setting up your
  account." / button "Confirm my email"
- recovery: "Reset your password" / "Tap the button below to choose
  a new password for your Field-N-Desk account." / "Reset my
  password"
- magic_link: "Sign in to Field-N-Desk" / "Tap the button below to
  sign in. This link works once and expires soon." / "Sign in"
- email_change: "Confirm your new email address" / "Tap the button
  below to confirm {{ .NewEmail }} as the new email address for
  your Field-N-Desk account." / "Confirm new email"
- invite: "You've been invited to Field-N-Desk" / "Tap the button
  below to accept your invitation and set up your account." /
  "Accept invitation"

Full HTML was prepared Dec 16, 2026 (inline styles, max-width
480px); regenerate from this spec when applying.

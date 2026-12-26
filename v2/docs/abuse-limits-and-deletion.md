# Abuse limits, photo privacy, deletion, export

Dec 26, 2026 (launch workstream B). Plain record of what protects
FieldNDesk, what the limits are, and what still needs a decision.

## Rate limits (app-level, DB-backed)

Table `rate_limit_hits` (migration 0016, applied live Dec 26, 2026).
Subjects stored as SHA-256 hashes only — no raw emails or IPs.
Blocked attempts log a `rate_limited` event to `system_events`
(Platform Admin → System Logs). Counting is lookback-window and
fail-open if the counter table is unreachable (abuse damping must
never lock real users out); a simultaneous burst can slip a few
past a cap before hits land. Policy: `lib/rate-limit-core.ts`.

| Action | Limit |
| --- | --- |
| Signup | 5/hour per IP, 3/hour per email |
| Password reset + confirmation resend | 3/hour per email, 10/hour per IP (reset) |
| Invite-code guessing | 10 failed tries/hour per account |
| Support tickets | 5/hour per business |
| Advisor burst | 10 checks/10 min per business (rules-only checks keep running) |
| Advisor monthly | 50 checks/month per business (existing) |
| Advisor global | 5,000 checks/month all businesses (`ADVISOR_GLOBAL_MONTHLY_CEILING`); alert event at 80%, model-backed checks pause at 100% until the 1st |

## Photo privacy

Both upload paths (multipart route + base64 action/sync) strip
metadata server-side before storage (`lib/photo-sanitize.ts`):
JPEG APP1 EXIF/XMP, PNG eXIf/text chunks, WebP EXIF/XMP chunks —
GPS location never reaches the bucket. Real file type is sniffed
from magic bytes; a mismatch with the declared type is rejected.
10 MB cap and per-business storage cap unchanged. No re-encode:
image bytes are untouched apart from metadata segments (client
canvas resize already bakes in orientation).

## Deletion cascade

Owner deleting their account (`lib/actions/account.ts`): photo
files deleted from storage, Stripe subscription cancelled +
customer deleted **in test mode only**, support tickets deleted,
system events scrubbed of email/business name, workspace row
deleted (FK cascade verified against the live schema — every
business table cascades), then the owner's login deleted. Crew
members' logins survive; they just lose access to that business.
**Launch decision needed:** when live billing turns on, deletion
must also cancel the real subscription — the current guard
deliberately refuses to touch Stripe with a live key so it can
never happen by accident.

## Export

Setup → Data: three CSVs (customers/jobs/money) plus "Complete
export (one file)" — JSON with every business table (customers,
jobs, line items, costs, invoices, payments, ledger, photos,
documents, price book, job events, voice notes, client updates,
Advisor alerts/prefs/usage, support tickets), team list, and a
photo file list with 1-hour signed download links. Invite code
and Stripe IDs are excluded on purpose.

## Supabase Auth session/lockout defaults (checked Dec 26, 2026)

Read from the live project config; nothing changed.

- Email confirmation required (`mailer_autoconfirm` off); signup open.
- Access token (JWT) 1 hour; refresh-token rotation on, reuse
  interval 10s; no session inactivity timeout or timebox
  (sessions last until sign-out/refresh failure); multiple
  sessions per user allowed.
- Built-in auth rate limits: 30 emails/hour, 30 OTP/hour,
  30 verifications/hour, 150 token refreshes/hour (per Supabase
  defaults) — these sit underneath the app-level limits above.
- Password minimum length is **6** in Supabase while the app tells
  users 8 — align to 8 in the dashboard before launch (existing
  passwords unaffected). Leaked-password (HIBP) check off; CAPTCHA
  off; MFA TOTP available but not required by the app; password
  change does not require the current password or reauthentication.
- No account lockout hook: brute-force sign-in is damped by
  Supabase's verification rate limit only. CAPTCHA on sign-in is
  the next step if abuse shows up in System Logs.

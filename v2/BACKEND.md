# FieldNDesk v2 — Backend

Formerly Contractor Corner (renamed Dec 15, 2026; fieldndesk.com not yet bought).

Next.js App Router + Supabase (Postgres, Auth, Storage) + Stripe TEST
mode only. Solo-contractor quote-to-cash: estimates, invoices, payments,
profit per job, offline sync, Advisor rules plus optional model feedback.

> **Placement note:** this tree belongs at `v2/` on branch
> `standalone-v2` in `Darknezz-0/contractor-corner`. Do NOT copy
> `node_modules/` or `.next/` over, and do NOT commit a real `.env.local`
> file. See "What remains" at the bottom for live blockers.

**No "AI" in user-facing copy anywhere in this backend.** The feature
is "Advisor", never "AI Advisor". Internal code naming (`ai`, `aiNote`,
`AiProvider`) is unchanged — it never reaches users. The Research tab
is NOT carried over (its content lives in `v2/docs/`).

## Run locally

```bash
cd v2
cp .env.example .env.local   # fill in real values (see below)
npm install
npm run dev                  # http://localhost:3000
npm run build                # production build (passes with no env vars set)
npm run typecheck
```

`npm run build` passes with NO env vars set: all env reads are lazy,
and pages/actions fail at request time with a clear message naming the
missing variable. Verified 2026-11-21: `next build` green on Next.js
15.5.29 (pinned `^15.5`, React 19, TypeScript strict). Smoke test the
same day: `/sign-in` 200, `/` 307 to sign-in, unauthenticated
`/api/sync/push` and `/api/export` 401 with a plain-language message.

## Env vars

| Variable | Required | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Supabase project URL — **needed from Rob** (no project exists yet) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | Anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Server only; never `NEXT_PUBLIC_`, never in the browser bundle |
| `STRIPE_SECRET_KEY` | Yes (billing) | **TEST mode only** (`sk_test_…`). `sk_live_` is refused at first use |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Yes (billing) | Test mode only (`pk_test_…`) |
| `STRIPE_WEBHOOK_SECRET` | Yes (billing) | Test webhook secret (`whsec_…`) |
| `STRIPE_PRICE_ID` | Yes (billing) | Test price id for the paid plan ($49.99/mo month-to-month, or $499/yr billed annually; two prices) — **not created yet** (see Stripe) |
| `NEXT_PUBLIC_APP_URL` | Yes | `https://fieldndesk.vercel.app` (primary; `field-n-desk.vercel.app` and `contractor-corner.vercel.app` aliases still work) |
| `OPENAI_API_KEY` | No | Server only; fresh separate Advisor key/billing. Blank = rules-only. Never `NEXT_PUBLIC_`, never in chat |
| `ADVISOR_MODEL` | No | Default `gpt-4o-mini` (currently listed for Rob's key). Change only when the deployed key lists the replacement, e.g. `gpt-6-luna` |
| `ADVISOR_MONTHLY_CEILING` | No | Default 50. Every model call counts; at the ceiling rules still run and no model call is made |
| `WORKSPACE_STORAGE_CAP_BYTES` | No | Default 5 GB (5368709120) |
| `NEXT_PUBLIC_FREE_JOB_LIMIT` | No | Default 5 |

## Auth model

- **Supabase Auth, email + password only.** Sign-up / sign-in /
  sign-out are server actions (`lib/actions/auth.ts`: `signUp`,
  `signIn`, `signOut`); `app/(auth)/callback/route.ts` handles the
  email-confirmation code exchange. `middleware.ts` refreshes the
  session on every request and redirects unauthenticated users to
  `/sign-in` (except auth routes and `/api/stripe/webhook`).
- **No name-picker login, no `local:primary` fallback.** v2's
  platform-verified `ctx.viewer` and `accounts.identity_key` are gone.
  `accounts.id` IS the Supabase Auth UUID (`uuid PK REFERENCES
  auth.users(id) ON DELETE CASCADE`). The `accounts` row is created by
  the `createAccount` action (idempotent upsert); a DB trigger on
  `auth.users` may also create it — either path works.
- **Session stages** (`getSession`): `no_account` → `no_business` →
  `ready`, same as v2, plus `claimableBusinessName` when an unowned
  business with real setup/records exists.
- **Business creation** (`createBusiness`): caller becomes owner
  (`owner_account_id`) with the chosen role; fresh 6-char invite code
  (same alphabet as v2, no ambiguous 0/O/1/I/L). Seeds
  `workspace_counters` (EST/INV from 1001) and default Advisor
  business preferences.
- **Invite-code join** (`joinBusiness`): code trimmed + uppercased;
  rejects unknown codes and accounts already in a business. **Joiners
  always start as FIELD** (CHANGE from v2's self-picked role — anyone
  with the code could grant themselves office and approve their own
  drafts). An office member promotes afterwards (`setMemberRole`).
- **Claim** (`claimBusiness`): claims the oldest unowned workspace
  holding real setup or records (the standalone form of v2's
  workspace-1 bridge — no hard-coded id, no pre-sign-in data).
- **Roles** live on `memberships.role` (`field` | `office`), one
  business per account (`UNIQUE(account_id)`).
- **Field sees no money** (Phase 0 fix, 2026-12-15): the Money and
  Prices tabs are hidden for field accounts and their pages redirect
  to Jobs; server payloads redact money for field — `getDashboard`
  zeroes the board and withholds unpaid/ledger/money follow-ups,
  `listJobs`/`getJob` zero quote/cost/profit, line-item prices and
  cost amounts, withhold invoices/documents/client texts, and scrub
  dollar amounts from history details; `getPriceBook` zeroes prices
  (names/units remain for the job-page picker); Advisor alerts are
  office-only; estimate/payment client texts are office-only; field
  line-item saves never set or overwrite a price. Office payloads are
  unchanged. Covered by `tests/role-money.test.ts`.

## RLS assumptions (Worker 2's migrations must provide these)

- RLS enabled on **every** table; `private.current_workspace_id()` /
  `private.current_role()` security-definer helpers as in
  ARCHITECTURE.md §5.
- Server code **also** scopes every query to the caller's workspace
  (`requireSess()` → `workspace_id = <id>` on every table). RLS is the
  backstop, not the only layer.
- **Service-role client use (server only, never the browser):**
  ledger/event inserts, document inserts, sync outbox/refs/conflicts
  writes, `workspace_counters` increments, `advisor_alerts` writes,
  Storage admin (signed URLs), the `createBusiness` transaction, and
  the Stripe webhook. Everything else uses the caller's RLS-scoped
  server client. See `lib/supabase/server.ts`.
- **Append-only tables are INSERT-only in code** (`ledger_entries`,
  `job_events`); frozen `documents` are INSERT-only. No update/delete
  code path touches them, except `deleteJob`'s guarded removal of a
  money-less job's rows (service-role, office-only, zero invoices).
- **Expected tables** (ARCHITECTURE.md §4 + §4.2 + §7.1 + §10.1):
  `workspaces` (plural — renamed from v2's singular `workspace`),
  `accounts`, `memberships`, `customers`, `jobs`, `line_items`,
  `costs`, `photos`, `voice_notes`, `invoices`, `payments`,
  `ledger_entries`, `price_books`, `price_book_items`, `sync_outbox`,
  `job_events`, `documents`, `sync_refs`, `client_updates`,
  `workspace_counters` (`workspace_id`, `estimate_seq`,
  `invoice_seq`, both starting 1000), `sync_conflicts`,
  `advisor_business_preferences`, `advisor_account_preferences`,
  `advisor_alerts`, `advisor_usage_monthly`. `members` is DEAD in v2
  — do not create it. `sync_refs` unique index is
  `(workspace_id, entity, client_ref)` (v2 omitted `entity`).
  `job_events` enum must include the new `advisor_alert_answered`
  type (the answer path tolerates its absence — see Advisor).
- **Optional columns** (code reads them via `select("*")` and defaults
  when absent, so the app works whether or not the migration adds
  them): `workspaces.free_job_limit` (default 5),
  `workspaces.is_paid`, `workspaces.storage_used_bytes`,
  `stripe_customer_id`, `stripe_subscription_id`,
  `subscription_status`, `subscription_current_period_end`.
- **Storage bucket:** `job-photos`, private. Object paths
  `<workspace_id>/<job_id>/<uuid>.<ext>`. Storage RLS: first path
  segment = caller's workspace id.

## Server actions (all in `lib/actions/`, re-exported from `lib/actions/index.ts`)

Every action validates input with one zod schema kept next to it.
Errors are plain-language `Error`s the UI can show. Office-gated
actions throw `"That's an office job — switch to an office account, or
ask the office to do it."` when a field member calls them.

### Session / onboarding (5, v2 §4.1)

| Action | Input | Output | Gate |
| --- | --- | --- | --- |
| `getSession` | `{}` | `{stage, accountName, suggestedName, businessName, role, claimableBusinessName}` | — |
| `createAccount` | `{displayName 1–80}` | `{ok}` | authed user |
| `createBusiness` | `{businessName 1–120, trade ≤80, role}` | `{ok, workspaceId}` | no membership yet |
| `joinBusiness` | `{inviteCode 1–20}` | `{ok, businessName}` | no membership yet; **always field** |
| `claimBusiness` | `{role}` | `{ok}` | no membership yet |

### Business / team (5, v2 §4.2)

| Action | Input | Output | Gate |
| --- | --- | --- | --- |
| `getState` | `{}` | `{businessName, trade, accountName, role, isOwner, inviteCode, members[], providers{human labels}, providerNames{raw, debug only}, jobsThisMonth, freeJobLimit, subscriptionStatus, isPaid}` | — |
| `updateWorkspace` | `{businessName ≤120, trade ≤80}` | `{ok}` | office |
| `regenerateInviteCode` | `{}` | `{inviteCode}` | office |
| `setMemberRole` | `{accountId (uuid), role}` | `{ok}` | office; owner's role can't change |
| `removeMember` | `{accountId (uuid)}` | `{ok}` | office; not self, not owner |

### Customers (3, v2 §4.3)

| Action | Input | Output | Gate |
| --- | --- | --- | --- |
| `listCustomers` | `{}` | `{customers[]: {…, jobCount}}` name asc | — |
| `saveCustomer` | `{id?, name 1–120, phone ≤40, email ≤120, address ≤300, notes ≤1000}` | `{id}` | — |
| `deleteCustomer` | `{customerId}` | `{ok}` | **office** (CHANGE from v2); throws when jobs exist |

### Jobs (7, v2 §4.4)

| Action | Input | Output | Gate |
| --- | --- | --- | --- |
| `listJobs` | `{}` | `{jobs[]: {…, quoteCents, costCents, profitCents, draftCount, archived, createdAt}}` newest first | — |
| `getJob` | `{jobId}` | Full detail: job (+`hasMoney`, `allowedNext`), lineItems, costs, photos (1-hour signed URLs), voiceNotes, invoices (+payments incl. refunds), documents (frozen lines), events (latest 200), updates, totals | — |
| `saveJob` | `{id?, customerId, title 1–160, description ≤2000, address ≤300, scheduledDate?}` | `{id}` | —; **free-tier limit enforced server-side on create** (see below) |
| `changeJobStatus` | `{jobId, status}` | `{status}` | — (state machine enforced) |
| `archiveJob` / `restoreJob` | `{jobId}` | `{ok}` | office |
| `deleteJob` | `{jobId}` | `{ok}` | office; **blocked when invoices exist**; also removes Storage objects |

Stage machine (enforced in `applyStatusTransition`):
`lead → quoted, scheduled, cancelled`; `quoted → scheduled, lead,
cancelled`; `scheduled → in_progress, quoted, cancelled`;
`in_progress → done, scheduled`; `done → invoiced, in_progress`;
`invoiced → paid, done`; `paid → invoiced` (refund reopen only);
`cancelled → lead`.

**Free-tier limit:** creating a job when the workspace already used
its monthly limit (workspace setting `free_job_limit`, default 5) is
rejected with a plain-language message pointing at Billing — unless
the workspace has an active/trialing subscription (unlimited). BTYH's
test workspace can be set to paid/unlimited. Editing is never
limited. (v2 counted and displayed the limit but never enforced it.)

### Line items, costs, voice notes, photos (8, v2 §4.5)

| Action | Input | Output | Gate |
| --- | --- | --- | --- |
| `saveLineItem` | `{id?, jobId, description 1–300, qty >0 ≤100000, unitPriceCents ≥0, kind, status: draft\|approved}` | `{id}` | **draft→approved requires office** (CHANGE — v2 gap); other edits any role |
| `deleteLineItem` | `{lineItemId}` | `{ok}` | **office** (draft delete = reject, logs `item_rejected`) |
| `addCost` | `{jobId, description 1–300, amountCents ≥0, kind}` | `{id}` | —; ledger `cost_recorded` −amount; runs the overrun check |
| `deleteCost` | `{costId}` | `{ok}` | **office** (CHANGE from v2); ledger `adjustment` +amount |
| `addVoiceNote` | `{jobId, transcript 1–5000, memberName ≤80}` | `{voiceNoteId, draftsCreated, aiNote}` | — |
| `addPhoto` | `{jobId, kind, caption ≤200, dataBase64, mimeType}` | `{photoId, url}` | —; MIME JPEG/PNG/WebP, 10 MB cap, storage cap |
| `deletePhoto` | `{photoId}` | `{ok}` | **office** (CHANGE from v2); also removes the Storage object |
| `addLineItemFromPriceBook` | `{jobId, priceBookItemId, qty >0 ≤100000}` | `{id}` | —; approved immediately, stamped with book version |

### Estimates, invoices, payments, refunds, export (6, v2 §4.6)

| Action | Input | Output | Gate |
| --- | --- | --- | --- |
| `issueEstimate` | `{jobId}` | `{number, totalCents, lineCount}` | office; quote > 0; freezes lines; runs Advisor estimate checks on the frozen copy |
| `createInvoice` | `{jobId, dueDate?}` | `{invoiceId, number, totalCents}` | office; quote > 0; **born `sent`** with `issued_date` = today (creating = issuing: frozen copy + ledger `invoice_issued` + counts as owed immediately); `done` → `invoiced` |
| `updateInvoiceStatus` | `{invoiceId, status: sent\|overdue}` | `{ok}` | office; `paid` is never an input and a paid invoice can't be moved by hand (refund reopens it); **no move back to draft** |
| `recordPayment` | `{invoiceId, amountCents >0, method 1–30, paidDate 4–10}` | `{invoiceStatus, paidCents, balanceCents}` | office; **overpayment REJECTED** (CHANGE from v2); balance 0 → invoice `paid`, job `invoiced` → `paid` |
| `recordRefund` | `{invoiceId, amountCents >0, method 1–30, note ≤300}` | `{invoiceStatus, paidCents, balanceCents}` | office; requires paid > 0, amount ≤ paid, invoice `sent`/`overdue`/`paid` (**draft invoices can't be refunded** — CHANGE); negative payment row + ledger `refund`; reopen flips `paid` → `sent`, job `paid` → `invoiced` |
| `exportData` | `{}` | `{customersCsv, jobsCsv, moneyCsv}` | office |

**Numbering (CHANGE):** per-workspace sequences in
`workspace_counters` (optimistic-concurrency increment), never
count-based — first numbers stay `EST-1001` / `INV-1001`, and a
deleted estimate's number is never reused.

**Ledger rules (preserved):** append-only; money in positive, money
out negative; `invoice_issued` +total, `payment_received` +amount,
`cost_recorded` −amount, `refund` −amount, `adjustment` +amount (cost
delete offset). Invoice `paid` is derived (`SUM(payments)`), never set
by hand. Profit per job = approved quote − costs; profit per month
from the ledger excluding `invoice_issued`.

### Client texts (4, v2 §4.7)

| Action | Input | Output | Gate |
| --- | --- | --- | --- |
| `draftClientUpdate` | `{jobId, kind: estimate\|en_route\|milestone\|payment\|custom, message ≤1000}` | `{updateId, message}` | **estimate/payment kinds office** (they quote dollars); other kinds any role; templates from first name + business + job title; custom requires a message |
| `sendClientUpdate` | `{updateId}` | `{delivered, note}` | —; draft-only adapter: `delivered: false` today, never marks sent |
| `markUpdateSent` | `{updateId}` | `{ok}` | —; manual "I sent it from my own phone" |
| `deleteClientUpdate` | `{updateId}` | `{ok}` | **office** (CHANGE from v2) |

### Price book (2, v2 §4.8)

| Action | Input | Output | Gate |
| --- | --- | --- | --- |
| `getPriceBook` | `{}` | `{versions[] desc, activeItems[]}` | —; field accounts get `unitPriceCents: 0` |
| `createPriceBookVersion` | `{name ≤120, items[] ≤500: {description 1–300, unit 1–30, unitPriceCents ≥0, kind}}` | `{version}` | office; new version = max + 1, old versions deactivated, never edited |

### Offline sync (2 + 2 new, v2 §4.9 + ARCHITECTURE.md §7)

| Action | Input | Output | Gate |
| --- | --- | --- | --- |
| `pushCaptures` | `{captures[] ≤100: {clientId 1–120, kind (7), payload}}` | `{results[]: {clientId, status: applied\|skipped\|failed, error}}` | —; **queued jobs enforce the free-tier limit** (same check as saveJob — 2026-11-27 fix) |
| `getSyncStatus` | `{}` | `{pending, applied, failed, recent[≤30]}` (counts over latest 200) | — |
| `listSyncConflicts` (NEW) | `{}` | `{conflicts[]: {id, jobId, outboxId, kind, fieldPayload, serverValue, createdAt}}` | — |
| `resolveSyncConflict` (NEW) | `{conflictId, resolution: kept_office\|applied_field}` | `{ok}` | office |

Per-kind apply (port of v2): `customer`/`job` via `sync_refs`
(a job whose customer hasn't synced yet fails retryable, never a
conflict); `voice_note`/`note` (Advisor extraction at sync time),
`cost`, `photo` (base64, MIME-checked), `status_change` (state
machine). **Conflict rule (new):** a `status_change` whose transition
is no longer legal — or whose `baseStatus` no longer matches the
server — is marked `failed` AND writes a `sync_conflicts` row (never
silent overwrite, never silent fail). Office resolves in Setup: Keep
office version (outbox stays `failed`, resolution noted) or Apply
field change (through the normal state machine, with a job event;
outbox marked `applied`). Voice notes, photos, costs, notes only ever
add rows and never conflict. No queued kind writes money fields.

### Dashboard (1, v2 §4.10)

| Action | Input | Output | Gate |
| --- | --- | --- | --- |
| `getDashboard` | `{}` | `{collectedMonthCents, outstandingCents, profitMonthCents, statusCounts{}, unpaid[], followUps[], ledger[≤25]}` | — |

Follow-ups merge (one feed): stale leads (>3 days in `lead`),
drafts waiting (grouped per job), overdue invoices, open Advisor
alerts (tagged `advisor: true`, at most one highlighted per job per
day), and open sync conflicts. The Advisor master switch hides all
Advisor items. `outstandingCents` sums every unpaid balance and
`unpaid[]` lists every invoice with balance > 0 and status ≠ `paid`,
so the two always agree (invoices are born `sent`; legacy `draft`
rows were already frozen/ledgered at creation and count as owed).

### Advisor (6 actions + model feedback)

Deterministic rules always run. When `OPENAI_API_KEY` is configured on
the server, Advisor also uses the OpenAI Responses API for field-note
draft extraction and estimate feedback. Default model: `gpt-4o-mini`
(the model currently listed for Rob's key); `ADVISOR_MODEL` can switch it
later only when the deployed Advisor key actually lists the replacement
model, such as `gpt-6-luna`. Setup shows the configured model honestly,
or "Rules only — model not connected" when no key is configured. See
`lib/advisor/model.ts`, `lib/advisor/checks.ts`, and
`lib/advisor/usage.ts`.

| Action | Input | Output | Gate |
| --- | --- | --- | --- |
| `getAdvisorPreferences` | `{}` | `{business{…5 toggles, margin_floor_percent (20), overrun_threshold_percent (100), proactiveness, advisor_enabled}, account{surfacing}, isOwner}` | — |
| `saveAdvisorBusinessPreferences` | full business prefs object | `{ok}` | office (incl. master off switch) |
| `saveAdvisorAccountPreferences` | `{surfacing: important_only\|important_and_savers\|everything}` | `{ok}` | own row only |
| `saveAdvisorQuestionnaire` | `{checks{5 booleans}, surfacing, proactiveness, margin_floor_percent}` | `{ok}` | owner only; skippable with defaults |
| `answerAdvisorAlert` | `{alertId, state: reviewed\|accounted_for\|dismissed}` | `{ok, suggestDisableCheck: checkType\|null}` | **office** (alerts quote money); the answer is recorded with who/how |
| `listAdvisorAlerts` | `{}` | `{alerts[≤50], advisorEnabled}` | —; field accounts get `alerts: []` |
| `getAdvisorUsage` | `{}` | `{month, used, limit, blocked, inferenceCalls}` | — (read-only; Setup shows "x of 50 checks used") |

**Monthly ceiling:** default 50 Advisor uses per business per month
(`ADVISOR_MONTHLY_CEILING`). One issued estimate, one cost-recorded check,
or one model-backed field-note extraction counts as one use in
`advisor_usage_monthly.check_runs`. Every actual model call also
increments `inference_calls`; estimate feedback increments
`inference_calls` without counting a second check run. At the ceiling,
no model call is made, but rules-only checks and rules-only field-note
extraction still run and notes/estimates are never blocked. The ceiling
applies to free and paid workspaces alike. The dashboard overrun re-check
never consumes the budget. See `lib/advisor/usage.ts`.

The five checks: unpaid invoices (past due + balance > 0, high);
cost overrun (costs ≥ threshold% of approved quote, high); forgotten
expenses (issued estimate has material + labour but no `other` line
and no disposal/dump/travel/delivery line, medium); estimates with no
materials / no labour (medium); estimates priced below your level
(medium). Triggers are events (estimate issued, cost recorded,
invoice due date passing, job done) — nothing runs on page load.
Suppression is keyed to the frozen document: same job + check +
document version, once answered, is never raised again; a re-issued
estimate is a new version. Dismissing a category three times in a row
returns `suggestDisableCheck` so the UI can prompt ONCE to turn that
check off (never a silent change). Wording is always a question, and
every alert says what was checked. **Decision (spec silent on the
formula):** low-margin = (estimate total − costs logged so far) /
estimate total < floor%; it only runs when at least one cost is
logged — with no costs the margin is undefined, not 100%.

**Model extraction and estimate feedback:** with a server key configured,
field notes become structured draft line items through strict JSON-schema
output validated in code. Drafts always wait for office approval. Prices
are never invented: a unit price is kept only when that exact cent amount
was stated in the note; otherwise it is forced to null. When an estimate
is issued, the model reviews the frozen lines plus job title/description
and trade for overlooked work, missing materials/labour, forgotten
expenses, and practical assistance. Useful feedback is stored once per
frozen document as an `estimate_feedback` Advisor alert (migration 0006)
with summary, capped suggestions, category, severity, reason, and basis.
Suggestions are questions/recommendations only; the model cannot change,
approve, send, invoice, or charge anything, and must not invent prices,
rates, supplier quotes, permit/code requirements, or job facts.

**Fallbacks:** no key, ceiling reached, Advisor switched off, timeout,
HTTP error, refusal, or malformed/invalid model output all fall back to
rules. Rules extraction still handles an hours mention ("worked 3 hours"
→ qty 3, price null). The note always saves and the estimate always
issues.

### Billing — NEW (3 actions; Stripe test mode only)

| Action | Input | Output | Gate |
| --- | --- | --- | --- |
| `getBillingStatus` | `{}` | `{status, currentPeriodEnd, hasSubscription, priceId}` | office |
| `startSubscriptionCheckout` | `{}` | `{url, sessionId}` | office + owner |
| `openBillingPortal` | `{}` | `{url}` | office + owner |

## API routes

| Route | Method | Body / query | Response | Auth |
| --- | --- | --- | --- | --- |
| `/api/sync/push` | POST | `{captures[] ≤100}` (same shape as `pushCaptures`) | `{results[]}` | session (401 otherwise) |
| `/api/photos/upload` | POST | multipart: `jobId`, `kind`, `caption?`, `file` (resized image) | `{photoId, url, key}` | session; 10 MB cap, MIME allowlist, storage cap (413 when full) |
| `/api/storage/sign` | POST | `{key}` | `{url, expiresInSeconds: 3600}` | session; key must start with `<workspace_id>/` (403 otherwise) |
| `/api/export` | GET | `?kind=customers\|jobs\|money` | CSV download `fieldndesk-<kind>-<date>.csv` | session; office only (403 otherwise) |
| `/api/stripe/checkout` | POST | — | `{url, sessionId}` | office + owner |
| `/api/stripe/portal` | POST | — | `{url}` | office + owner |
| `/api/stripe/webhook` | POST | raw Stripe event (signature-verified) | `{received: true}` | Stripe signature |

## Provider adapters (`lib/adapters/`)

Same `providers = {storage, payments, sms, ai}` shape as v2; swap =
write one new adapter object, no action or UI changes.

| Adapter | Implementation | Notes |
| --- | --- | --- |
| Storage (`supabase_storage`) | Supabase Storage, private `job-photos` bucket; `getUrl` mints a 1-hour signed URL | Paths `<workspace_id>/<job_id>/<uuid>.<ext>`; `deletePhoto` removes the object (v2 orphaned it) |
| Payments (`manual`) | Record-only, `providerRef: null` | Customer card payments are **Stage 4** — do not build them here |
| SMS (`draft_only`) | Always `delivered: false`, honest "stays a draft" note | Real texting is Stage 4, one provider at a time, with Rob's approval |
| Advisor (`openai:<model>` when configured, otherwise `rules_only`) | Responses API strict structured output for field-note drafts + estimate feedback; rules fallback always available | Server key only; default `gpt-4o-mini`; `ADVISOR_MODEL` configurable; ceiling + `inference_calls` counting |

Setup's Connected services rows show **human labels** ("Supabase
Storage", "By hand", "Drafts only", "Advisor model: GPT-4o mini" when
configured, or "Rules only — model not connected" when not). Raw adapter
names are in `getState().providerNames` for debugging only and must
never be displayed.

## Stripe test mode

- Scope: **the contractor's own subscription only** — product
  "FieldNDesk", recurring test prices of **$49.99/mo month-to-month** and
  **$499/yr billed annually** (pricing changed by Rob Dec 21, 2026; originally locked by Rob
  Dec 16, 2026; not a price Cherylene agreed to).
  Customer card payments are Stage 4.
- `lib/stripe/client.ts` **refuses `sk_live_` / `pk_live_` at first
  use** and requires `sk_test_` keys. Keys come from the connected
  Stripe connector, never from chat, never in code or docs.
- Checkout: Setup → Billing → Stripe Checkout (test mode) → success/
  cancel return to `/setup?billing=…`. The webhook (not the redirect)
  writes `workspaces.stripe_customer_id / stripe_subscription_id /
  subscription_status / subscription_current_period_end`.
- Webhook handles `checkout.session.completed`,
  `customer.subscription.created/updated/deleted`,
  `invoice.payment_failed` (sets status `past_due`; the Setup banner
  links to the billing portal). Cancelling ends access at period end;
  the app must not hard-lock a business out of its own data —
  read-only export access remains.
- **BLOCKED 2026-11-21:** the Stripe connector reports
  `reauthorization_required` — the test product/price could NOT be
  created in this run. Rob must reconnect Stripe at
  `https://agent.meta.ai/connectors/connect/stripe`, then create the
  test product + $49.99/mo and $499/yr prices and put its id in `STRIPE_PRICE_ID`.
  No live keys, no purchases, no upgrades anywhere in this stage.

## Pages in this scaffold

Auth pages (`(auth)/sign-in`, `(auth)/sign-up`, `(auth)/callback`),
the onboarding page (`(app)/onboarding`, incl. the Advisor
questionnaire at `?advisor=1`), and the app shell are real and
functional. The five tab pages (Jobs, Customers, Money, Prices,
Setup) are **minimal verification placeholders** that render real
data from the actions — the frontend worker (3b) replaces them with
the full screens (black/silver/gold theme, logo assets, jump-nav,
scroll-to-top, Getting Started checklist). Logo files are text SVG assets in `v2/public/` (`logo-full.svg`,
`logo-mark.svg`) so they push with the rest of the code; the earlier
JPG versions never reached the deployed repo and 404'd in production.

## Decisions / deviations from the spec (all deliberate, flagged)

1. **All deletes are office-only** (task brief): `deleteCustomer`,
   `deleteCost`, `deletePhoto`, `deleteClientUpdate` are office-gated
   here, where ARCHITECTURE.md §5's RLS sketch left costs/photos/
   customers/client-updates as any-member. `deleteLineItem` and
   `deleteJob` were already office in the spec. Parent to confirm.
2. **Free-tier limit enforced** in `saveJob` (spec §12.2 default
   recommendation): limit = workspace setting (`free_job_limit`,
   default 5), unlimited when subscribed.
3. **Overpayment rejected; draft-invoice refunds rejected** (spec
   §12.9 defaults — "tighten").
4. **Join is field-only** (spec §2.2 CHANGE).
5. **Claim adapted, not dropped:** `claimBusiness` claims the oldest
   unowned workspace with real setup/records (no hard-coded id).
6. **Low-margin formula** defined (see Advisor): (estimate − logged
   costs) / estimate; only when costs exist.
7. **Unpaid-invoice suppression** is keyed per job (not per invoice):
   dismissing an overdue-invoice alert for a job suppresses that
   job's overdue follow-ups. Per-invoice suppression needs the
   invoice id in the alert key — a small follow-up if wanted.
8. **No `vercel.json`** — the Vercel project sets `rootDirectory: v2`
   in its own settings; nothing in the repo needs to set it.
9. **Next.js 15.5 pinned** (not "latest stable") for the stable
   `@supabase/ssr` middleware pattern. Revisit when 3b starts if the
   team wants Next 16 (`proxy.ts` convention).
10. **`advisor_alert_answered` event write is best-effort:** the
    answer is always recorded on the alert row; the job-event insert
    is skipped silently if the migration's enum lacks the new type.

## What remains before live use

The Advisor model code is implemented and tested with mocked fetch only;
it is **not live yet**. Remaining blockers, in order:

1. **Fresh separate Advisor key/billing:** create the deployed Advisor
   OpenAI key/billing separately from Muse's ChatGPT connector credit.
   Put `OPENAI_API_KEY` and `ADVISOR_MODEL=gpt-4o-mini` in Vercel server
   environment variables. Never put the key in chat, client code, or a
   `NEXT_PUBLIC_` variable. Switch `ADVISOR_MODEL` to `gpt-6-luna` only
   if/when the deployed key's model list actually includes it.
2. **Supabase project:** URL + anon key + service-role key via the secure
   flow; run migrations `0001`–`0006` in order (0006 adds the
   `estimate_feedback` alert type); create the private `job-photos`
   bucket and storage policies.
3. **Vercel deployment:** re-authorize the Precision Web Concepts team
   scope, deploy the FieldNDesk Vercel project from branch
   `standalone-v2` with root directory `v2`, and set all server env vars.
4. **Stripe re-auth** → create the test product/price → `STRIPE_PRICE_ID`;
   verify Checkout + webhook in test mode only.
5. **Email provider** for job-status notifications (free Resend account +
   server API key via secure flow), then wire/test the adapter.
6. **Live verification:** two test accounts, one business, second joins by
   code as field; full quote-to-cash loop; field-note draft extraction;
   estimate feedback alert; ceiling behavior; offline sync idempotency;
   RLS spot-checks; user-facing "AI" wording sweep (must be zero).
7. Do NOT merge `standalone-v2` into `main`, touch the v1 demo, deploy to
   Cloudflare, or message BTYH without Rob's explicit go-ahead.

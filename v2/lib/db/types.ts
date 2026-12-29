// Database row shapes. These mirror ARCHITECTURE.md §4 (SQLite → Postgres
// mapping) and the migration tables Worker 2 is writing in v2/supabase/.
// Table names: `workspaces` (plural — the v2 singular `workspace` was
// renamed); every other table keeps its v2 name. `accounts.id` is the
// Supabase Auth UUID (text/uuid). Ids elsewhere are bigint identity
// columns; Supabase JS returns them as numbers.
//
// Columns marked OPTIONAL are read with `select("*")` and defaulted in
// code when the migration has not added them yet:
// - workspaces.free_job_limit (default 4) and workspaces.is_paid — the
//   free-tier limit is a workspace setting (see saveJob).
// - workspaces.storage_used_bytes, stripe_* / subscription_* — added by
//   the spec's workspaces shape; read the same way.

export type Role = "field" | "office";

export type JobStatus =
  | "lead"
  | "quoted"
  | "scheduled"
  | "in_progress"
  | "done"
  | "invoiced"
  | "paid"
  | "cancelled";

export type LineKind = "labor" | "material" | "other";
export type LineSource = "manual" | "voice_draft" | "price_book" | "history" | "suggested";
export type LineStatus = "draft" | "approved";
export type PhotoKind = "before" | "after" | "receipt" | "site";
export type InvoiceStatus = "draft" | "sent" | "paid" | "overdue";
export type PaymentKind = "payment" | "refund";
export type LedgerType =
  | "invoice_issued"
  | "payment_received"
  | "cost_recorded"
  | "refund"
  | "adjustment";
export type SyncKind =
  | "voice_note"
  | "photo"
  | "cost"
  | "status_change"
  | "note"
  | "customer"
  | "job";
export type SyncStatus = "pending" | "applied" | "failed";
export type DocumentKind = "estimate" | "invoice";
export type UpdateKind = "estimate" | "en_route" | "milestone" | "payment" | "custom";
export type UpdateStatus = "draft" | "sent";

export interface WorkspaceRow {
  id: number;
  business_name: string;
  trade: string;
  owner_account_id: string | null;
  invite_code: string;
  updated_at: string;
  storage_used_bytes?: number | null;
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
  subscription_status?: string | null;
  subscription_current_period_end?: string | null;
  // Billing lifecycle (migration 0017): end of the period actually
  // paid for + scheduled-cancel flag. Absent pre-migration.
  subscription_paid_through?: string | null;
  subscription_cancel_at_period_end?: boolean | null;
  // OPTIONAL workspace settings (see header note).
  free_job_limit?: number | null;
  is_paid?: boolean | null;
  // First-two-months-free trial (migration 0010; opt-in, no card).
  trial_started_at?: string | null;
  trial_ends_at?: string | null;
  created_at?: string | null;
  // Feature toggles + size preset (migration 0007; lib/features.ts).
  features?: Record<string, unknown> | null;
  business_size?: string | null;
}

export interface AccountRow {
  id: string;
  display_name: string;
  created_at: string;
}

export interface MembershipRow {
  id: number;
  account_id: string;
  workspace_id: number;
  role: Role;
  created_at: string;
}

export interface CustomerRow {
  id: number;
  workspace_id: number;
  name: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
  created_at: string;
}

export interface JobRow {
  id: number;
  workspace_id: number;
  customer_id: number;
  title: string;
  description: string;
  address: string;
  status: JobStatus;
  scheduled_date: string | null;
  archived_at: string | null;
  assigned_account_id?: string | null;
  created_at: string;
  updated_at: string;
}

export type QuickEstimateStatus = "draft" | "converted" | "discarded";

export interface QuickEstimateRow {
  id: number;
  workspace_id: number;
  creator_account_id: string | null;
  creator_name: string;
  status: QuickEstimateStatus;
  customer_name: string;
  customer_phone: string;
  address: string;
  title: string;
  description: string;
  converted_customer_id: number | null;
  converted_job_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface LineItemRow {
  id: number;
  workspace_id: number;
  job_id: number | null;
  quick_estimate_id?: number | null;
  description: string;
  qty: number;
  unit_price_cents: number;
  kind: LineKind;
  source: LineSource;
  status: LineStatus;
  price_book_version: number | null;
  suggested_low_cents?: number | null;
  suggested_high_cents?: number | null;
  price_confidence?: "high" | "medium" | "low" | null;
  price_basis?: string | null;
  created_at: string;
}

export interface CostRow {
  id: number;
  workspace_id: number;
  job_id: number;
  description: string;
  amount_cents: number;
  kind: LineKind;
  created_at: string;
}

export interface PhotoRow {
  id: number;
  workspace_id: number;
  job_id: number | null;
  quick_estimate_id?: number | null;
  blob_key: string;
  storage_provider: string;
  kind: PhotoKind;
  caption: string;
  size_bytes?: number | null;
  created_at: string;
}

export interface VoiceNoteRow {
  id: number;
  workspace_id: number;
  job_id: number | null;
  quick_estimate_id?: number | null;
  transcript: string;
  member_name: string;
  created_at: string;
}

export interface InvoiceRow {
  id: number;
  workspace_id: number;
  job_id: number;
  number: string;
  total_cents: number;
  status: InvoiceStatus;
  issued_date: string | null;
  due_date: string | null;
  created_at: string;
}

export interface PaymentRow {
  id: number;
  workspace_id: number;
  invoice_id: number;
  amount_cents: number;
  kind: PaymentKind;
  method: string;
  provider: string;
  provider_ref: string | null;
  paid_date: string;
  created_at: string;
}

export interface LedgerRow {
  id: number;
  workspace_id: number;
  job_id: number | null;
  invoice_id: number | null;
  type: LedgerType;
  amount_cents: number;
  note: string;
  created_at: string;
}

export interface PriceBookRow {
  id: number;
  workspace_id: number;
  version: number;
  name: string;
  is_active: boolean;
  created_at: string;
}

export interface PriceBookItemRow {
  id: number;
  workspace_id: number;
  price_book_id: number;
  description: string;
  unit: string;
  unit_price_cents: number;
  kind: LineKind;
  created_at: string;
}

export interface SyncOutboxRow {
  id: number;
  workspace_id: number;
  client_id: string;
  kind: SyncKind;
  payload_json: Record<string, unknown> | string;
  status: SyncStatus;
  error: string | null;
  created_at: string;
  applied_at: string | null;
}

export interface JobEventRow {
  id: number;
  workspace_id: number;
  job_id: number;
  account_id: string | null;
  actor_name: string;
  type: string;
  detail: string;
  created_at: string;
}

export interface DocumentRow {
  id: number;
  workspace_id: number;
  job_id: number;
  invoice_id: number | null;
  kind: DocumentKind;
  number: string;
  lines_json: SnapshotLine[] | string;
  total_cents: number;
  issued_by_name: string;
  created_at: string;
}

export interface SnapshotLine {
  description: string;
  qty: number;
  unit_price_cents: number;
  kind: LineKind;
}

export interface SyncRefRow {
  id: number;
  workspace_id: number;
  client_ref: string;
  entity: "customer" | "job";
  entity_id: number;
  created_at: string;
}

export interface ClientUpdateRow {
  id: number;
  workspace_id: number;
  job_id: number;
  kind: UpdateKind;
  message: string;
  channel: string;
  status: UpdateStatus;
  created_at: string;
}

export interface WorkspaceCounterRow {
  workspace_id: number;
  estimate_seq: number;
  invoice_seq: number;
}

export interface SyncConflictRow {
  id: number;
  workspace_id: number;
  job_id: number;
  outbox_id: number | null;
  kind: "status_change" | "job_edit";
  field_payload: Record<string, unknown>;
  server_value: Record<string, unknown>;
  state: "open" | "resolved";
  resolved_by: string | null;
  resolution: "kept_office" | "applied_field" | null;
  created_at: string;
  resolved_at: string | null;
}

export interface AdvisorUsageMonthlyRow {
  id: number;
  workspace_id: number;
  month: string; // "YYYY-MM" (Chicago)
  inference_calls: number;
  ceiling: number;
  // Added by migration 0005: check runs used this month (one per
  // event-triggered Advisor evaluation or model-backed field-note
  // extraction). inference_calls counts actual Advisor model calls.
  check_runs?: number | null;
  created_at: string;
  updated_at: string;
}

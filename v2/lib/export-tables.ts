// Tables included in the full export (workspace-scoped). Kept out of
// the "use server" action file, which may only export async functions.
export const FULL_EXPORT_TABLES = [
  "customers",
  "quick_estimates",
  "jobs",
  "line_items",
  "costs",
  "invoices",
  "payments",
  "ledger_entries",
  "photos",
  "documents",
  "price_books",
  "price_book_items",
  "job_events",
  "voice_notes",
  "client_updates",
  "advisor_alerts",
  "advisor_business_preferences",
  "advisor_usage_monthly",
  "support_tickets",
] as const;

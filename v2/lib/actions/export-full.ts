"use server";

// Full export-my-data (Dec 26, 2026): one JSON file with EVERY
// workspace-scoped table plus the photo file list (each with a
// 1-hour signed download URL). Office only. Complements the three
// CSVs from exportData — this is the completeness backstop so a
// business leaving FieldNDesk takes everything, not a summary.
//
// Deliberately excluded: invite_code and Stripe IDs (credentials,
// not business records), sync internals (outbox/refs/conflicts),
// system_events and admin_audit_log (platform records), and other
// members' account rows beyond name/role in `team`.

import { adminDb } from "@/lib/db/helpers";
import { requireOffice, requireSess } from "@/lib/db/session";
import { storageAdapter } from "@/lib/adapters/storage";

/** Every table included in the full export (workspace-scoped). */
export const FULL_EXPORT_TABLES = [
  "customers",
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

export async function exportFullData() {
  const sess = await requireSess();
  requireOffice(sess);
  const admin = adminDb();

  const tables: Record<string, unknown[]> = {};
  for (const table of FULL_EXPORT_TABLES) {
    const { data, error } = await admin
      .from(table)
      .select("*")
      .eq("workspace_id", sess.wsId)
      .order("id", { ascending: true })
      .limit(10000);
    if (error) throw new Error(`Exporting ${table} failed: ${error.message}`);
    tables[table] = data ?? [];
  }

  // Photo files: metadata rows above + a signed URL per file so the
  // actual images can be downloaded (links work for 1 hour).
  const photoFiles: { blobKey: string; downloadUrl: string | null }[] = [];
  for (const p of tables.photos as { blob_key: string }[]) {
    let downloadUrl: string | null = null;
    try {
      downloadUrl = await storageAdapter.getUrl(p.blob_key);
    } catch {
      downloadUrl = null;
    }
    photoFiles.push({ blobKey: p.blob_key, downloadUrl });
  }

  // Team: memberships joined to account name/email.
  const { data: members } = await admin
    .from("memberships")
    .select("account_id, role, created_at")
    .eq("workspace_id", sess.wsId);
  const team: unknown[] = [];
  for (const m of (members ?? []) as { account_id: string; role: string; created_at: string }[]) {
    const { data: acct } = await admin
      .from("accounts")
      .select("display_name")
      .eq("id", m.account_id)
      .maybeSingle();
    team.push({ ...m, ...(acct as object | null) });
  }

  const ws = sess.workspace as unknown as Record<string, unknown>;
  const business = { ...ws };
  delete business.invite_code;
  delete business.stripe_customer_id;
  delete business.stripe_subscription_id;

  return {
    exportedAt: new Date().toISOString(),
    note: "FieldNDesk full export. Photo downloadUrl links expire 1 hour after export — download the photo files promptly. Invite code and payment-processor IDs are not included.",
    business,
    team,
    tables,
    photoFiles,
  };
}

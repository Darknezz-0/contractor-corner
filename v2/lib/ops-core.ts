// Pure ops helpers (FieldNDesk launch workstream A, Dec 26, 2026):
// backups, cron auth, health env report, error-alert rate limiting,
// Resend webhook signature check. Dependency-free except node:crypto so
// tests can import directly. No secret VALUES ever leave these helpers —
// only presence booleans and decisions.

import { createHmac, timingSafeEqual } from "node:crypto";

/** Every public table, in restore-friendly order (parents first). */
export const BACKUP_TABLES = [
  "accounts",
  "workspaces",
  "memberships",
  "customers",
  "price_books",
  "price_book_items",
  "jobs",
  "line_items",
  "costs",
  "invoices",
  "payments",
  "ledger_entries",
  "job_events",
  "documents",
  "photos",
  "voice_notes",
  "client_updates",
  "advisor_business_preferences",
  "advisor_account_preferences",
  "advisor_alerts",
  "advisor_usage_monthly",
  "workspace_counters",
  "sync_outbox",
  "sync_refs",
  "sync_conflicts",
  "support_tickets",
  "admin_audit_log",
  "stripe_events",
  "system_events",
] as const;

export const BACKUP_BUCKET = "db-backups";
export const BACKUP_KEEP_DAILY = 14;

export interface BackupExport {
  version: 1;
  created_at: string;
  source: string;
  counts: Record<string, number>;
  tables: Record<string, unknown[]>;
}

export function backupPath(date: Date): string {
  return `daily/${date.toISOString().slice(0, 10)}.json`;
}

/** Paths to delete so only the newest `keep` daily backups remain. */
export function backupsToPrune(names: string[], keep = BACKUP_KEEP_DAILY): string[] {
  const daily = names
    .filter((n) => /^\d{4}-\d{2}-\d{2}\.json$/.test(n))
    .sort()
    .reverse();
  return daily.slice(keep).map((n) => `daily/${n}`);
}

/** Parse + validate a backup export. Throws with a plain reason. */
export function parseBackupExport(text: string): BackupExport {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Backup file is not valid JSON.");
  }
  const d = data as Partial<BackupExport>;
  if (d.version !== 1 || typeof d.created_at !== "string" || !d.tables || typeof d.tables !== "object") {
    throw new Error("Backup file is missing version/created_at/tables.");
  }
  for (const [table, rows] of Object.entries(d.tables)) {
    if (!Array.isArray(rows)) throw new Error(`Backup table ${table} is not a row list.`);
    const declared = d.counts?.[table];
    if (typeof declared === "number" && declared !== rows.length) {
      throw new Error(`Backup table ${table} count mismatch: header ${declared}, rows ${rows.length}.`);
    }
  }
  return d as BackupExport;
}

/**
 * Cron authorization decision. Fail closed:
 * - CRON_SECRET set: only the exact Bearer token (Vercel Cron) passes.
 * - CRON_SECRET missing: only a signed-in platform admin passes, so the
 *   endpoint is never publicly triggerable while Rob's env step is pending.
 */
export function cronAuthDecision(input: {
  secret: string | undefined;
  authorization: string | null;
  isAdmin: boolean;
}): { ok: boolean; via: "cron_secret" | "admin" | null; reason?: string } {
  if (input.secret) {
    return input.authorization === `Bearer ${input.secret}`
      ? { ok: true, via: "cron_secret" }
      : { ok: false, via: null, reason: "unauthorized" };
  }
  if (input.isAdmin) return { ok: true, via: "admin" };
  return { ok: false, via: null, reason: "cron_secret_not_set" };
}

/** Env names the health endpoint reports presence for (names only). */
export const HEALTH_ENV_NAMES = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "RESEND_API_KEY",
  "CRON_SECRET",
  "ADMIN_EMAILS",
  "OPENAI_API_KEY",
  "STRIPE_SECRET_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "RESEND_WEBHOOK_SECRET",
] as const;

export function envPresence(
  env: Record<string, string | undefined>,
  names: readonly string[] = HEALTH_ENV_NAMES,
): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const n of names) out[n] = Boolean(env[n]);
  return out;
}

/** At most one error-alert email per window (default 60 minutes). */
export function shouldSendErrorAlert(input: {
  lastAlertAt: number | null;
  now: number;
  windowMs?: number;
}): boolean {
  if (input.lastAlertAt === null) return true;
  return input.now - input.lastAlertAt >= (input.windowMs ?? 60 * 60 * 1000);
}

/**
 * Verify a Resend (Svix) webhook signature.
 * secret is the whsec_... value from the Resend dashboard.
 */
export function verifyResendSignature(input: {
  secret: string;
  svixId: string | null;
  svixTimestamp: string | null;
  svixSignature: string | null;
  body: string;
  nowSeconds?: number;
}): boolean {
  const { secret, svixId, svixTimestamp, svixSignature, body } = input;
  if (!secret || !svixId || !svixTimestamp || !svixSignature) return false;
  const ts = Number(svixTimestamp);
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > 5 * 60) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const expected = createHmac("sha256", key)
    .update(`${svixId}.${svixTimestamp}.${body}`)
    .digest();
  for (const part of svixSignature.split(" ")) {
    const sig = part.split(",")[1];
    if (!sig) continue;
    const given = Buffer.from(sig, "base64");
    if (given.length === expected.length && timingSafeEqual(given, expected)) return true;
  }
  return false;
}

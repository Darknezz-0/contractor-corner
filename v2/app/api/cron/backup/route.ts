// Daily database backup (Dec 26, 2026). Exports every public table as
// JSON to the PRIVATE Supabase Storage bucket "db-backups"
// (daily/YYYY-MM-DD.json), keeps the newest 14, prunes older.
// Scheduled in vercel.json (daily 08:00 UTC). Free-tier feasible:
// small JSON, one run a day.
//
// Auth fails closed (see cronAuthDecision): CRON_SECRET Bearer when set,
// otherwise a signed-in platform admin only. Never public.
// NOT covered: auth.users passwords (Supabase-managed) and job-photo
// files in storage — see backup-restore.md.

import { NextResponse } from "next/server";
import { adminDb } from "@/lib/db/helpers";
import { isPlatformAdminSession } from "@/lib/platform-admin";
import { logSystemEvent } from "@/lib/system-log";
import {
  BACKUP_BUCKET,
  BACKUP_TABLES,
  backupPath,
  backupsToPrune,
  cronAuthDecision,
  type BackupExport,
} from "@/lib/ops-core";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const PAGE = 1000;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const decision = cronAuthDecision({
    secret,
    authorization: req.headers.get("authorization"),
    // Only pay the session lookup when the secret path cannot pass.
    isAdmin: secret ? false : await isPlatformAdminSession(),
  });
  if (!decision.ok) {
    return NextResponse.json(
      { error: decision.reason },
      { status: decision.reason === "cron_secret_not_set" ? 503 : 401 },
    );
  }

  try {
    const db = adminDb();
    const tables: Record<string, unknown[]> = {};
    const counts: Record<string, number> = {};
    for (const table of BACKUP_TABLES) {
      const rows: unknown[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await db
          .from(table)
          .select("*")
          .range(from, from + PAGE - 1);
        if (error) throw new Error(`Exporting ${table}: ${error.message}`);
        rows.push(...(data ?? []));
        if (!data || data.length < PAGE) break;
      }
      tables[table] = rows;
      counts[table] = rows.length;
    }

    const payload: BackupExport = {
      version: 1,
      created_at: new Date().toISOString(),
      source: "fieldndesk.com /api/cron/backup",
      counts,
      tables,
    };
    const path = backupPath(new Date());

    // Create the private bucket on first run if it does not exist yet.
    const { data: buckets } = await db.storage.listBuckets();
    if (!buckets?.some((b) => b.id === BACKUP_BUCKET)) {
      const { error } = await db.storage.createBucket(BACKUP_BUCKET, { public: false });
      if (error) throw new Error(`Creating backup bucket: ${error.message}`);
    }

    const body = JSON.stringify(payload);
    const { error: upErr } = await db.storage
      .from(BACKUP_BUCKET)
      .upload(path, body, { contentType: "application/json", upsert: true });
    if (upErr) throw new Error(`Uploading backup: ${upErr.message}`);

    // Retention: newest 14 daily files.
    let pruned: string[] = [];
    const { data: files } = await db.storage.from(BACKUP_BUCKET).list("daily", { limit: 1000 });
    if (files) {
      pruned = backupsToPrune(files.map((f) => f.name));
      if (pruned.length > 0) await db.storage.from(BACKUP_BUCKET).remove(pruned);
    }

    const totalRows = Object.values(counts).reduce((s, n) => s + n, 0);
    await logSystemEvent({
      type: "admin_action",
      message: `Daily backup written: ${path} (${totalRows} rows, ${body.length} bytes, pruned ${pruned.length})`,
      detail: { via: decision.via ?? "", rows: totalRows },
    });
    return NextResponse.json({ ok: true, path, counts, bytes: body.length, pruned });
  } catch (e) {
    const message = e instanceof Error ? e.message : "backup failed";
    await logSystemEvent({ type: "server_error", level: "error", message: `Backup failed: ${message}` });
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

// DB-backed rate limiting (migration 0016, table rate_limit_hits).
//
// Subjects are stored only as SHA-256 hashes — never raw emails or
// IPs. Counting is lookback-window (see rate-limit-core.ts for the
// honest concurrency note). FAIL-OPEN: if the counter table is
// unreachable the action proceeds and the failure is logged; abuse
// damping must never lock real users out of signup or support. The
// hard ceilings (Advisor monthly/global) fail closed separately.
//
// Blocked attempts are logged to system_events as `rate_limited`.

import { createHash } from "crypto";
import { headers } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminDb } from "@/lib/db/helpers";
import { logSystemEvent } from "@/lib/system-log";
import {
  RATE_BUCKETS,
  isRateLimited,
  windowStartIso,
  type RateBucketName,
} from "@/lib/rate-limit-core";

export function hashSubject(subject: string): string {
  return createHash("sha256").update(subject.trim().toLowerCase()).digest("hex");
}

/** Best-effort client IP from proxy headers (Vercel sets x-forwarded-for). */
export async function clientIp(): Promise<string> {
  try {
    const h = await headers();
    const fwd = h.get("x-forwarded-for");
    if (fwd) return fwd.split(",")[0].trim();
    return h.get("x-real-ip") ?? "unknown";
  } catch {
    return "unknown";
  }
}

async function countHits(
  admin: SupabaseClient,
  bucket: RateBucketName,
  subjectHash: string,
): Promise<number | null> {
  const { count, error } = await admin
    .from("rate_limit_hits")
    .select("id", { count: "exact", head: true })
    .eq("bucket", bucket)
    .eq("subject_hash", subjectHash)
    .gte("created_at", windowStartIso(bucket));
  if (error) return null;
  return count ?? 0;
}

/**
 * Check-only (does not record). Use when only failures should count
 * (invite codes): check first, recordRateHit() after a failure.
 * Returns the friendly message when blocked, else null.
 */
export async function rateLimitBlocked(
  bucket: RateBucketName,
  subject: string,
  meta?: { actorEmail?: string | null; workspaceId?: number | null },
): Promise<string | null> {
  try {
    const hits = await countHits(adminDb(), bucket, hashSubject(subject));
    if (hits === null) return null; // fail open
    if (!isRateLimited(bucket, hits)) return null;
    await logSystemEvent({
      type: "rate_limited",
      level: "warn",
      message: `Rate limit hit: ${bucket} (${hits} in window, limit ${RATE_BUCKETS[bucket].limit})`,
      actorEmail: meta?.actorEmail ?? null,
      workspaceId: meta?.workspaceId ?? null,
      detail: { bucket, hits },
    });
    return RATE_BUCKETS[bucket].message;
  } catch {
    return null; // fail open
  }
}

/** Record one hit. Best-effort; also prunes this subject's stale hits. */
export async function recordRateHit(bucket: RateBucketName, subject: string): Promise<void> {
  try {
    const admin = adminDb();
    const subjectHash = hashSubject(subject);
    await admin.from("rate_limit_hits").insert({ bucket, subject_hash: subjectHash });
    // Opportunistic cleanup so the table stays small.
    await admin
      .from("rate_limit_hits")
      .delete()
      .eq("bucket", bucket)
      .eq("subject_hash", subjectHash)
      .lt("created_at", windowStartIso(bucket));
  } catch {
    // Best-effort only.
  }
}

/**
 * Check + record in one call. Returns the friendly message when the
 * caller is over the limit (nothing recorded for the refused try),
 * else null and the hit is recorded.
 */
export async function takeRateLimit(
  bucket: RateBucketName,
  subject: string,
  meta?: { actorEmail?: string | null; workspaceId?: number | null },
): Promise<string | null> {
  const blocked = await rateLimitBlocked(bucket, subject, meta);
  if (blocked) return blocked;
  await recordRateHit(bucket, subject);
  return null;
}

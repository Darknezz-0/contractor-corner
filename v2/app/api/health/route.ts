// Public health check (Dec 26, 2026) for UptimeRobot free monitoring.
// Reports DB reachability + env-var PRESENCE (names only, never values).
// 200 when the database answers, 503 when it does not, so a simple
// keyword/status monitor can alert Rob. No user data is returned.

import { NextResponse } from "next/server";
import { adminDb } from "@/lib/db/helpers";
import { envPresence } from "@/lib/ops-core";

export const dynamic = "force-dynamic";

export async function GET() {
  const env = envPresence(process.env);
  let dbOk = false;
  let dbError: string | null = null;
  try {
    const { error } = await adminDb().from("workspaces").select("id").limit(1);
    dbOk = !error;
    dbError = error ? error.message : null;
  } catch (e) {
    dbError = e instanceof Error ? e.message : "database unreachable";
  }
  return NextResponse.json(
    {
      status: dbOk ? "ok" : "degraded",
      db: dbOk ? "ok" : "error",
      ...(dbError ? { db_error: dbError.slice(0, 200) } : {}),
      env,
      time: new Date().toISOString(),
    },
    { status: dbOk ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}

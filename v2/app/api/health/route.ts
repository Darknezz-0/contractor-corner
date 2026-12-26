// Public health check for uptime monitoring. Reports status + DB
// reachability only (Dec 26, 2026 final integration: env-var presence
// and raw DB error text removed from the public response — that detail
// belongs in Platform Admin / system logs, not on a public URL).
// 200 when the database answers, 503 when it does not.

import { NextResponse } from "next/server";
import { adminDb } from "@/lib/db/helpers";

export const dynamic = "force-dynamic";

export async function GET() {
  let dbOk = false;
  try {
    const { error } = await adminDb().from("workspaces").select("id").limit(1);
    dbOk = !error;
  } catch {
    dbOk = false;
  }
  return NextResponse.json(
    {
      status: dbOk ? "ok" : "degraded",
      db: dbOk ? "ok" : "error",
      time: new Date().toISOString(),
    },
    { status: dbOk ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}

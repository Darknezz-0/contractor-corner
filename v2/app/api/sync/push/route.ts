// POST /api/sync/push — offline outbox sync (the route form of the
// pushCaptures server action; kept as a route because the payload is
// batch JSON, up to 100 captures, and the device client posts it
// directly). Idempotent by client_id; per-capture results
// (applied | skipped | failed + error). Never silently overwrites or
// silently fails a status clash — those become sync_conflicts rows.

import { NextResponse } from "next/server";
import { z } from "zod";
import { pushCaptures } from "@/lib/actions/sync";
import { requireSess } from "@/lib/db/session";

const bodySchema = z.object({
  captures: z
    .array(
      z.object({
        clientId: z.string().min(1).max(120),
        kind: z.enum([
          "voice_note",
          "photo",
          "cost",
          "status_change",
          "note",
          "customer",
          "job",
        ]),
        payload: z.record(z.string(), z.unknown()),
      }),
    )
    .max(100),
});

export async function POST(req: Request) {
  try {
    await requireSess();
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Sign in first." },
      { status: 401 },
    );
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Request body must be JSON." }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid sync payload.", details: parsed.error.flatten() },
      { status: 400 },
    );
  }
  try {
    const result = await pushCaptures(parsed.data);
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Sync failed." },
      { status: 500 },
    );
  }
}

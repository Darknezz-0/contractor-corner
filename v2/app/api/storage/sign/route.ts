// POST /api/storage/sign — mints a 1-hour signed URL for a private
// job-photos object. The key must belong to the caller's workspace
// (first path segment = workspace id); anything else is rejected.
// Body: { "key": "<workspace_id>/<job_id>/<uuid>.<ext>" }

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSess } from "@/lib/db/session";
import { storageAdapter } from "@/lib/adapters/storage";

const bodySchema = z.object({ key: z.string().min(1).max(300) });

export async function POST(req: Request) {
  let sess;
  try {
    sess = await requireSess();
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
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const key = parsed.data.key;
  if (!key.startsWith(`${sess.wsId}/`)) {
    return NextResponse.json(
      { error: "That photo does not belong to your business." },
      { status: 403 },
    );
  }
  try {
    const url = await storageAdapter.getUrl(key);
    return NextResponse.json({ url, expiresInSeconds: 3600 });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Could not open that photo." },
      { status: 500 },
    );
  }
}

// POST /api/photos/upload — direct photo upload (multipart/form-data).
// The preferred upload path for the frontend: the browser resizes first
// (max edge 1400px, JPEG 0.82 — the v2 rule), then posts the file here.
// The server enforces the 10 MB cap, the MIME allowlist, and the
// per-workspace storage cap (default 5 GB), stores the file in the
// private `job-photos` bucket at <workspace_id>/<job_id>/<uuid>.<ext>,
// files the photo row, and returns a 1-hour signed URL.
//
// Fields: jobId (number), kind (before|after|receipt|site),
// caption (optional, ≤200), file (the resized image).
// The base64 `addPhoto` server action is kept for v2 parity (offline
// outbox photos still travel as base64 inside sync captures).

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSess } from "@/lib/db/session";
import { db, dbError, getJobRow, logEvent, photoStorageKey } from "@/lib/db/helpers";
import { storageAdapter, MAX_PHOTO_BYTES } from "@/lib/adapters/storage";
import { workspaceStorageCapBytes } from "@/lib/env";
import { sanitizePhoto } from "@/lib/photo-sanitize";

const MIME_ALLOWLIST = ["image/jpeg", "image/png", "image/webp"] as const;

const formSchema = z.object({
  jobId: z.coerce.number().int().positive(),
  kind: z.enum(["before", "after", "receipt", "site"]),
  caption: z.string().max(200).optional().default(""),
});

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
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Request must be multipart form data." }, { status: 400 });
  }
  const parsed = formSchema.safeParse({
    jobId: form.get("jobId"),
    kind: form.get("kind"),
    caption: form.get("caption") ?? "",
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid upload fields.", details: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No photo file was uploaded." }, { status: 400 });
  }
  if (!MIME_ALLOWLIST.includes(file.type as (typeof MIME_ALLOWLIST)[number])) {
    return NextResponse.json(
      { error: "Photos must be JPEG, PNG or WebP images." },
      { status: 400 },
    );
  }
  if (file.size > MAX_PHOTO_BYTES) {
    return NextResponse.json(
      { error: "That photo is too big — 10 MB is the limit after resizing." },
      { status: 400 },
    );
  }
  try {
    await getJobRow(sess, parsed.data.jobId);
    const used = Number(sess.workspace.storage_used_bytes ?? 0);
    if (used + file.size > workspaceStorageCapBytes()) {
      return NextResponse.json(
        {
          error:
            "This business is out of photo storage — delete some old photos or raise the cap before uploading more.",
        },
        { status: 413 },
      );
    }
    // Strip EXIF/GPS/XMP metadata server-side before anything is
    // stored; also verifies the bytes really are the declared type.
    let cleaned;
    try {
      cleaned = sanitizePhoto(new Uint8Array(await file.arrayBuffer()), file.type);
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : "That photo could not be read." },
        { status: 400 },
      );
    }
    const key = photoStorageKey(sess.wsId, parsed.data.jobId, cleaned.mimeType);
    await storageAdapter.put(key, cleaned.bytes, cleaned.mimeType);
    const client = await db();
    const { data: inserted, error } = await client
      .from("photos")
      .insert({
        workspace_id: sess.wsId,
        job_id: parsed.data.jobId,
        blob_key: key,
        storage_provider: storageAdapter.name,
        kind: parsed.data.kind,
        caption: parsed.data.caption.trim(),
        size_bytes: cleaned.bytes.byteLength,
      })
      .select("id")
      .single();
    if (error) {
      await storageAdapter.remove(key).catch(() => undefined);
      throw dbError("Saving the photo", error);
    }
    const row = inserted as { id: number };
    await logEvent(sess, parsed.data.jobId, "photo_added", `${parsed.data.kind} photo added`);
    const url = await storageAdapter.getUrl(key);
    return NextResponse.json({ photoId: row.id, url, key });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Photo upload failed." },
      { status: 500 },
    );
  }
}

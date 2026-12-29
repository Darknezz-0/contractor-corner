// Resend bounce/complaint webhook (Dec 26, 2026). Logs email.bounced
// and email.complained into system_events so bad addresses are visible
// in Platform Admin instead of silently hurting deliverability.
// Chicken-and-egg (Dec 29, 2026): Resend will not create the webhook
// (and so will not issue the whsec_ secret) unless this endpoint
// answers 2xx, but the secret cannot exist before the webhook does.
// So while RESEND_WEBHOOK_SECRET is missing, answer 200 for endpoint
// validation only — the body is never read, processed, or logged.
// The moment the secret is set in Vercel and redeployed, full svix
// signature verification below is enforced exactly as before.
// Rob's setup steps are in email-deliverability-uptime.md.

import { NextResponse } from "next/server";
import { verifyResendSignature } from "@/lib/ops-core";
import { logSystemEvent } from "@/lib/system-log";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) {
    // Validation-only 200 so Resend lets Rob create the webhook and
    // get the secret. Nothing is read, processed, or logged.
    return NextResponse.json({ ok: true, configured: false });
  }
  const body = await req.text();
  const ok = verifyResendSignature({
    secret,
    svixId: req.headers.get("svix-id"),
    svixTimestamp: req.headers.get("svix-timestamp"),
    svixSignature: req.headers.get("svix-signature"),
    body,
  });
  if (!ok) return NextResponse.json({ error: "bad_signature" }, { status: 401 });

  let event: { type?: string; data?: { to?: string[]; subject?: string } };
  try {
    event = JSON.parse(body);
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }

  if (event.type === "email.bounced" || event.type === "email.complained") {
    const to = event.data?.to?.[0] ?? null;
    await logSystemEvent({
      type: "server_error",
      level: "warn",
      message: `Resend ${event.type}${to ? ` for ${to}` : ""} — check this address before emailing it again`,
      actorEmail: to,
    });
  }
  return NextResponse.json({ ok: true });
}

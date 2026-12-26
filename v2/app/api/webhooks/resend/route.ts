// Resend bounce/complaint webhook (Dec 26, 2026). Logs email.bounced
// and email.complained into system_events so bad addresses are visible
// in Platform Admin instead of silently hurting deliverability.
// Fails closed: without RESEND_WEBHOOK_SECRET (whsec_... from the
// Resend dashboard) it answers 503 and logs nothing. Rob's setup steps
// are in email-deliverability-uptime.md.

import { NextResponse } from "next/server";
import { verifyResendSignature } from "@/lib/ops-core";
import { logSystemEvent } from "@/lib/system-log";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "webhook_not_configured" }, { status: 503 });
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

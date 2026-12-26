"use server";

// Support escalation (Rob, Dec 16, 2026): quick answers first, a human
// always one tap away. The form sends to fieldndesk@gmail.com through
// Resend (free tier, verified precisionwebconcepts.com domain) when
// RESEND_API_KEY is set in Vercel; until then it reports the mailto
// fallback so the panel is never a dead end.

import { z } from "zod";
import { requireSess } from "@/lib/db/session";
import { adminDb } from "@/lib/db/helpers";
import { logSystemEvent } from "@/lib/system-log";
import { takeRateLimit } from "@/lib/rate-limit";

const supportRequest = z.object({
  replyEmail: z.string().email().max(200),
  message: z.string().min(1).max(4000),
});

export async function sendSupportMessage(input: z.infer<typeof supportRequest>) {
  const args = supportRequest.parse(input);
  const sess = await requireSess();
  const supportBlocked = await takeRateLimit("support_workspace", String(sess.workspace.id), {
    actorEmail: sess.userEmail,
    workspaceId: sess.workspace.id,
  });
  if (supportBlocked) return { sent: false as const, reason: "rate_limited" as const, ticketId: null, message: supportBlocked };
  // Ticket first (Dec 18, 2026): every request is recorded with a
  // ticket number, even before email sending is configured.
  const { data: ticket, error: ticketErr } = await adminDb()
    .from("support_tickets")
    .insert({
      workspace_id: sess.workspace.id,
      business_name: sess.workspace.business_name ?? null,
      requester_name: sess.actorName,
      requester_role: sess.role,
      reply_email: args.replyEmail,
      message: args.message,
    })
    .select("id")
    .single();
  const ticketId = (ticket as { id: number } | null)?.id ?? null;
  if (ticketErr) {
    // QA Dec 26, 2026: never silently lose the ticket record.
    await logSystemEvent({ type: "server_error", level: "error", message: `Support ticket insert failed: ${ticketErr.message}`, actorEmail: sess.userEmail, workspaceId: sess.workspace.id, businessName: sess.workspace.business_name });
  }
  await logSystemEvent({ type: "support_ticket", message: `Support ticket #${ticketId ?? "?"} submitted (${sess.role})`, actorEmail: sess.userEmail, workspaceId: sess.workspace.id, businessName: sess.workspace.business_name, detail: { ticketId } });
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { sent: false as const, reason: "not_configured" as const, ticketId };

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: "FieldNDesk <support@fieldndesk.com>",
      to: ["fieldndesk@gmail.com"],
      reply_to: args.replyEmail,
      subject: `FieldNDesk support #${ticketId ?? "?"} — ${sess.workspace.business_name ?? "a business"}`,
      text: [
        `Business: ${sess.workspace.business_name ?? ""}`,
        `From: ${sess.actorName} (${sess.role})`,
        `Account email: ${sess.userEmail ?? ""}`,
        `Reply to: ${args.replyEmail}`,
        "",
        args.message,
      ].join("\n"),
    }),
  });
  if (!res.ok) {
    await logSystemEvent({ type: "server_error", level: "error", message: `Support ticket #${ticketId ?? "?"} email send failed (HTTP ${res.status})`, workspaceId: sess.workspace.id, businessName: sess.workspace.business_name });
    return { sent: false as const, reason: "send_failed" as const, ticketId };
  }
  // Auto-acknowledge only after the ticket email actually sent
  // (QA Dec 26, 2026 — the ack used to go out even on send failure,
  // promising a same-day reply nobody had received).
  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: "FieldNDesk <support@fieldndesk.com>",
      to: [args.replyEmail],
      subject: `We got your message — ticket #${ticketId ?? "?"}`,
      text: `Thanks for reaching out. Your support ticket is #${ticketId ?? "?"}. A person will reply the same business day. If you can't work because of this, reply and say URGENT.\n\nFieldNDesk`,
    }),
  }).catch(() => undefined);
  return { sent: true as const, ticketId };
}

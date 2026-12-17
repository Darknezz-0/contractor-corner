"use server";

// Support escalation (Rob, Dec 16, 2026): quick answers first, a human
// always one tap away. The form sends to fieldndesk@gmail.com through
// Resend (free tier, verified precisionwebconcepts.com domain) when
// RESEND_API_KEY is set in Vercel; until then it reports the mailto
// fallback so the panel is never a dead end.

import { z } from "zod";
import { requireSess } from "@/lib/db/session";

const supportRequest = z.object({
  replyEmail: z.string().email().max(200),
  message: z.string().min(1).max(4000),
});

export async function sendSupportMessage(input: z.infer<typeof supportRequest>) {
  const args = supportRequest.parse(input);
  const sess = await requireSess();
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { sent: false as const, reason: "not_configured" as const };

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: "FieldNDesk <fieldndesk@precisionwebconcepts.com>",
      to: ["fieldndesk@gmail.com"],
      reply_to: args.replyEmail,
      subject: `FieldNDesk support — ${sess.workspace.business_name ?? "a business"}`,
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
  if (!res.ok) return { sent: false as const, reason: "send_failed" as const };
  return { sent: true as const };
}

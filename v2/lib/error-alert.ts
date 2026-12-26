// Error alert email (Dec 26, 2026): when a system_events row is logged
// at level "error", email Rob via Resend — at most once an hour.
// Rate limit is enforced two ways: an in-memory timestamp per server
// instance, plus a "[alert-sent]" marker row in system_events so other
// instances see it too. Best-effort: alerting must never break the
// action being logged, and the marker is inserted directly (not via
// logSystemEvent) so it cannot recurse.

import { adminDb } from "@/lib/db/helpers";
import { shouldSendErrorAlert } from "@/lib/ops-core";
import { sanitizeLogMessage } from "@/lib/system-log-core";

const ALERT_MARKER = "[alert-sent]";
let lastAlertAt: number | null = null;

export async function maybeSendErrorAlert(event: {
  type: string;
  message: string;
}): Promise<void> {
  try {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) return;
    const now = Date.now();
    if (!shouldSendErrorAlert({ lastAlertAt, now })) return;

    const db = adminDb();
    const since = new Date(now - 60 * 60 * 1000).toISOString();
    const { data: recent } = await db
      .from("system_events")
      .select("created_at")
      .like("message", `${ALERT_MARKER}%`)
      .gte("created_at", since)
      .limit(1);
    if (recent && recent.length > 0) {
      lastAlertAt = now;
      return;
    }

    // Claim the window before sending so a burst sends one email.
    lastAlertAt = now;
    const to = process.env.ALERT_EMAIL ?? "fieldndesk@gmail.com";
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: "FieldNDesk <support@fieldndesk.com>",
        to: [to],
        subject: "FieldNDesk error alert",
        text: `FieldNDesk logged a server error:\n\n[${event.type}] ${sanitizeLogMessage(event.message)}\n\nFurther error emails are paused for 1 hour. Details: Platform Admin → System Logs on fieldndesk.com.`,
      }),
    });
    await db.from("system_events").insert({
      level: "warn",
      event_type: "server_error",
      message: `${ALERT_MARKER} error alert email ${res.ok ? "sent" : `failed (${res.status})`}`,
      detail: {},
    });
  } catch (e) {
    console.error("[error-alert] failed:", e instanceof Error ? e.message : e);
  }
}

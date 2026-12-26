// Server-side system logger (Rob, Dec 26, 2026). Best-effort: logging
// must never break the action being logged. Writes to system_events
// (migration 0015) via service role; read only in Platform Admin.
// No secrets, no passwords, no message bodies — email + business name
// only where support needs them.

import { adminDb } from "@/lib/db/helpers";
import {
  sanitizeLogDetail,
  sanitizeLogMessage,
  type SystemEventType,
  type SystemLogLevel,
} from "@/lib/system-log-core";
import { maybeSendErrorAlert } from "@/lib/error-alert";

export async function logSystemEvent(event: {
  type: SystemEventType;
  message: string;
  level?: SystemLogLevel;
  actorEmail?: string | null;
  workspaceId?: number | null;
  businessName?: string | null;
  detail?: Record<string, unknown>;
}): Promise<void> {
  try {
    await adminDb().from("system_events").insert({
      level: event.level ?? "info",
      event_type: event.type,
      message: sanitizeLogMessage(event.message),
      actor_email: event.actorEmail?.toLowerCase() ?? null,
      workspace_id: event.workspaceId ?? null,
      business_name: event.businessName ?? null,
      detail: sanitizeLogDetail(event.detail),
    });
  } catch (e) {
    console.error("[system-log] insert failed:", e instanceof Error ? e.message : e);
  }
  // Error-level events also email Rob (rate-limited to 1/hour inside).
  if ((event.level ?? "info") === "error") {
    await maybeSendErrorAlert({ type: event.type, message: event.message });
  }
}

/** Log a server error with context; message sanitized. */
export async function logServerError(
  context: string,
  error: unknown,
  meta?: {
    actorEmail?: string | null;
    workspaceId?: number | null;
    businessName?: string | null;
    detail?: Record<string, unknown>;
  },
): Promise<void> {
  console.error(`[${context}]`, error instanceof Error ? error.message : error);
  await logSystemEvent({
    type: "server_error",
    level: "error",
    message: `${context}: ${sanitizeLogMessage(error)}`,
    actorEmail: meta?.actorEmail,
    workspaceId: meta?.workspaceId,
    businessName: meta?.businessName,
    detail: meta?.detail,
  });
}

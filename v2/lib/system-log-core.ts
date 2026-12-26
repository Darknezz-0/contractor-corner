// Pure helpers for system logs — sanitizing so secrets never land in
// system_events. Kept dependency-free so tests can import directly.

export const SYSTEM_EVENT_TYPES = [
  "signup",
  "signup_failed",
  "business_created",
  "business_joined",
  "trial_started",
  "checkout_attempt",
  "checkout_failed",
  "subscription_event",
  "payment_failed",
  "refund_issued",
  "support_ticket",
  "password_reset_requested",
  "password_changed",
  "admin_action",
  "rate_limited",
  "account_deleted",
  "advisor_global_ceiling",
  "server_error",
] as const;

export type SystemEventType = (typeof SYSTEM_EVENT_TYPES)[number];
export type SystemLogLevel = "info" | "warn" | "error";

const SECRET_PATTERNS: [RegExp, string][] = [
  [/\bsk_(live|test)_[A-Za-z0-9]+/g, "sk_$1_[redacted]"],
  [/\bBearer\s+[A-Za-z0-9._\-]+/gi, "Bearer [redacted]"],
  [/\b(password|passwd|secret|token|api[_-]?key|authorization)\s*[:=]\s*\S+/gi, "$1=[redacted]"],
  [/\beyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+/g, "[jwt redacted]"],
  [/\b[0-9a-f]{32,}\b/gi, "[redacted]"],
];

/** Redact anything secret-looking and cap length. */
export function sanitizeLogMessage(input: unknown, max = 500): string {
  let s = input instanceof Error ? input.message : String(input ?? "");
  for (const [re, rep] of SECRET_PATTERNS) s = s.replace(re, rep);
  s = s.replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

const DROP_KEYS = /pass|secret|token|key|auth|cookie|card|cvc/i;

/** Keep only small, safe detail values; drop secret-named keys entirely. */
export function sanitizeLogDetail(
  detail: Record<string, unknown> | undefined,
): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  if (!detail) return out;
  for (const [k, v] of Object.entries(detail)) {
    if (DROP_KEYS.test(k)) continue;
    if (v === null || typeof v === "boolean" || typeof v === "number") out[k] = v;
    else if (typeof v === "string") out[k] = sanitizeLogMessage(v, 200);
    // objects/arrays dropped — logs stay flat and safe
  }
  return out;
}

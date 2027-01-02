// Pure rate-limit policy — buckets, windows, friendly messages.
// Dependency-free so tests import it directly. The DB-backed counter
// lives in lib/rate-limit.ts (table rate_limit_hits, migration 0016).
//
// Honest limits: counting is fixed-window-by-lookback (count hits in
// the last N seconds). It is not atomic under heavy concurrency — a
// burst of simultaneous requests can slip a few past the cap before
// their hits land. That is fine for abuse damping; the hard money
// ceilings (Advisor 50/month per business, global Advisor ceiling)
// are enforced separately in lib/advisor/usage.ts.

export interface RateBucket {
  /** Max hits allowed inside the window. */
  limit: number;
  /** Window length in seconds. */
  windowSeconds: number;
  /** Plain-language message shown when blocked. */
  message: string;
}

export const RATE_BUCKETS = {
  // Account creation: per source IP and per email address.
  signup_ip: {
    limit: 5,
    windowSeconds: 3600,
    message: "Too many new accounts from here just now. Wait a bit and try again.",
  },
  signup_email: {
    limit: 3,
    windowSeconds: 3600,
    message: "Too many tries with that email just now. Wait a bit and try again — or sign in if you already have an account.",
  },
  // Password-reset / confirmation emails: per email and per IP.
  reset_email: {
    limit: 3,
    windowSeconds: 3600,
    message: "Too many reset emails just now. Wait a few minutes, then try again — or use the newest link already in your inbox.",
  },
  reset_ip: {
    limit: 10,
    windowSeconds: 3600,
    message: "Too many reset emails just now. Wait a few minutes, then try again — or use the newest link already in your inbox.",
  },
  // Invite-code guessing: only FAILED attempts are recorded.
  invite_fail: {
    limit: 10,
    windowSeconds: 3600,
    message: "Too many invite-code tries. Wait a bit, double-check the code with the business owner, then try again.",
  },
  // Support tickets: per business (each ticket can send two emails).
  support_workspace: {
    limit: 5,
    windowSeconds: 3600,
    message: "You've sent several support messages in the last hour — we have them. Give us a little time to reply before sending another.",
  },
  // Advisor burst: per business, on top of the 50/month ceiling.
  // Customer approval-link signing: per link token hash.
  approval_sign: {
    limit: 10,
    windowSeconds: 3600,
    message: "Too many tries on this link. Wait a bit, then try again.",
  },
  advisor_burst: {
    limit: 10,
    windowSeconds: 600,
    message: "Advisor is catching its breath — that's a lot of checks in a few minutes. Wait a bit and try again.",
  },
} as const satisfies Record<string, RateBucket>;

export type RateBucketName = keyof typeof RATE_BUCKETS;

/** True when `hitsInWindow` already reaches the bucket limit. */
export function isRateLimited(bucket: RateBucketName, hitsInWindow: number): boolean {
  return hitsInWindow >= RATE_BUCKETS[bucket].limit;
}

/** ISO timestamp for the start of the bucket's lookback window. */
export function windowStartIso(bucket: RateBucketName, now: Date = new Date()): string {
  return new Date(now.getTime() - RATE_BUCKETS[bucket].windowSeconds * 1000).toISOString();
}

/**
 * Global Advisor spend ceiling (all businesses combined, per month).
 * Default 5,000 checks/month; override with
 * ADVISOR_GLOBAL_MONTHLY_CEILING. At 80% an alert event is logged;
 * at 100% further model-backed checks are refused with a friendly
 * message until the 1st. Rules-only checks keep working.
 */
export function advisorGlobalCeiling(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.ADVISOR_GLOBAL_MONTHLY_CEILING ?? 5000);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 5000;
}

export type GlobalCeilingState = "ok" | "alert" | "blocked";

export function globalCeilingState(totalUsed: number, ceiling: number): GlobalCeilingState {
  if (totalUsed >= ceiling) return "blocked";
  if (totalUsed >= Math.ceil(ceiling * 0.8)) return "alert";
  return "ok";
}

export const ADVISOR_GLOBAL_BLOCKED_MESSAGE =
  "Advisor has hit its overall limit for this month and is paused until the 1st. Your jobs, estimates and records all still work as normal.";

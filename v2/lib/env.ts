// Environment access. All reads are lazy (function calls, never module
// top-level) so `next build` passes with no env vars set. Every caller
// gets a clear, plain-language error when a required variable is missing.
//
// SECURITY: no secret value is ever printed, logged, or returned. Only
// the variable NAME appears in error messages.

export function supabaseUrl(): string {
  const v = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!v) {
    throw new Error(
      "Supabase is not configured — set NEXT_PUBLIC_SUPABASE_URL (see .env.example).",
    );
  }
  return v;
}

export function supabaseAnonKey(): string {
  const v = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!v) {
    throw new Error(
      "Supabase is not configured — set NEXT_PUBLIC_SUPABASE_ANON_KEY (see .env.example).",
    );
  }
  return v;
}

export function supabaseServiceRoleKey(): string {
  const v = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!v) {
    throw new Error(
      "Supabase is not configured — set SUPABASE_SERVICE_ROLE_KEY (server only, see .env.example).",
    );
  }
  return v;
}

export function appUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
}

export function advisorMonthlyCeiling(): number {
  const n = Number(process.env.ADVISOR_MONTHLY_CEILING ?? 50);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 50;
}

export function workspaceStorageCapBytes(): number {
  const n = Number(process.env.WORKSPACE_STORAGE_CAP_BYTES ?? 5 * 1024 ** 3);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 5 * 1024 ** 3;
}

export function freeJobLimit(): number {
  const n = Number(process.env.NEXT_PUBLIC_FREE_JOB_LIMIT ?? 4);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 4;
}

/** True when the required Supabase env vars are present (no values read). */
export function hasSupabaseConfig(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY &&
      process.env.SUPABASE_SERVICE_ROLE_KEY,
  );
}

/** Global Advisor ceiling across all businesses (see rate-limit-core). */
export function advisorGlobalMonthlyCeiling(): number {
  const n = Number(process.env.ADVISOR_GLOBAL_MONTHLY_CEILING ?? 5000);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 5000;
}

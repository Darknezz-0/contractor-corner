// Server Supabase clients (SSR-safe, cookie-based).
//
// Two clients, used for different jobs — see ARCHITECTURE.md §5:
//
// - `createServerSupabaseClient()` — the CALLER's client (anon key +
//   the user's session cookie). RLS applies. Use for all normal business
//   reads/writes; every query is also explicitly scoped to the caller's
//   workspace_id in code (defence in depth).
// - `createServiceSupabaseClient()` — the SERVICE-ROLE client. Bypasses
//   RLS. Server-only, never reaches the browser. Use ONLY for:
//     * ledger_entries / job_events inserts (RLS forbids direct inserts)
//     * documents inserts (frozen snapshots)
//     * sync_outbox / sync_refs / sync_conflicts writes
//     * workspace_counters increments (per-workspace EST/INV sequences)
//     * advisor_alerts writes
//     * Storage admin (signed URLs for the private job-photos bucket)
//     * the createBusiness transaction (workspace + membership insert)
//     * Stripe webhook processing (no user session exists there)

import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import {
  supabaseAnonKey,
  supabaseServiceRoleKey,
  supabaseUrl,
} from "@/lib/env";

export async function createServerSupabaseClient(): Promise<SupabaseClient> {
  const cookieStore = await cookies();
  return createServerClient(supabaseUrl(), supabaseAnonKey(), {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options),
          );
        } catch {
          // setAll is called from Server Components where setting cookies
          // is not allowed; middleware refreshes the session instead.
        }
      },
    },
  });
}

export function createServiceSupabaseClient(): SupabaseClient {
  return createClient(supabaseUrl(), supabaseServiceRoleKey(), {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

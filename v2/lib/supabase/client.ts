// Browser Supabase client (anon key, RLS-scoped). Used only for Auth
// flows from the browser and direct Storage uploads with storage RLS
// policies. All business mutations go through Next.js Server Actions —
// the browser never holds the service-role key.
"use client";

import { createBrowserClient } from "@supabase/ssr";
import { supabaseAnonKey, supabaseUrl } from "@/lib/env";

export function createBrowserSupabaseClient() {
  return createBrowserClient(supabaseUrl(), supabaseAnonKey());
}

// Session middleware: refreshes the Supabase Auth session on every
// request and redirects unauthenticated users to /sign-in (except for
// the auth routes and the Stripe webhook, which has no user session).
// The (app) pages themselves call requireSess() and handle the
// no_account / no_business stages via the onboarding page.

import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseAnonKey, supabaseUrl } from "@/lib/env";

const PUBLIC_PATHS = ["/sign-in", "/sign-up", "/forgot-password", "/reset-password", "/callback", "/auth/callback", "/manifest.webmanifest", "/robots.txt", "/sitemap.xml", "/.well-known/assetlinks.json", "/delete-account", "/privacy", "/terms", "/disclaimer", "/cookies", "/acceptable-use", "/dpa", "/subprocessors", "/dmca", "/accessibility", "/help"];

export async function middleware(req: NextRequest) {
  let res = NextResponse.next({ request: req });
  let supabase;
  try {
    supabase = createServerClient(supabaseUrl(), supabaseAnonKey(), {
      cookies: {
        getAll() {
          return req.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) =>
            req.cookies.set(name, value),
          );
          res = NextResponse.next({ request: req });
          cookiesToSet.forEach(({ name, value, options }) =>
            res.cookies.set(name, value, options),
          );
        },
      },
    });
  } catch {
    // Supabase not configured: let the request through; pages and
    // actions fail with a clear message instead of a redirect loop.
    return res;
  }
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const path = req.nextUrl.pathname;
  const isPublic =
    PUBLIC_PATHS.some((p) => path === p || path.startsWith(`${p}/`)) ||
    path.startsWith("/api/stripe/webhook");
  if (!user && !isPublic && !path.startsWith("/api/")) {
    const signIn = new URL("/sign-in", req.url);
    return NextResponse.redirect(signIn);
  }
  return res;
}

export const config = {
  matcher: [
    // All paths except static assets and Next internals.
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};

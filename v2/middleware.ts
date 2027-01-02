// Session middleware: refreshes the Supabase Auth session on every
// request and redirects unauthenticated users to /sign-in (except for
// the public landing/pricing pages, auth routes, customer approval
// links, and the Stripe webhook, which has no user session).
// Landing/pricing exemption restored Dec 27, 2026 and again Jan 2,
// 2027 after the approval-route edit dropped "/" and "/pricing" —
// guarded by tests/routes.test.ts; do not remove them.
// The (app) pages themselves call requireSess() and handle the
// no_account / no_business stages via the onboarding page.

import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseAnonKey, supabaseUrl } from "@/lib/env";

const PUBLIC_PATHS = ["/", "/pricing", "/sign-in", "/sign-up", "/forgot-password", "/reset-password", "/callback", "/auth/callback", "/manifest.webmanifest", "/robots.txt", "/sitemap.xml", "/.well-known/assetlinks.json", "/delete-account", "/privacy", "/terms", "/disclaimer", "/cookies", "/acceptable-use", "/dpa", "/subprocessors", "/dmca", "/accessibility", "/help", "/approve"];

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
  // Perf (Dec 27, 2026): getUser() here was a network round trip on
  // EVERY navigation. Middleware only gates signed-out visitors, so
  // check for the auth cookie locally; every page/action still calls
  // getUser() server-side and enforces real auth.
  void supabase;
  const hasAuthCookie = req.cookies
    .getAll()
    .some((c) => c.name.startsWith("sb-") && c.name.includes("auth-token"));
  const path = req.nextUrl.pathname;
  const isPublic =
    PUBLIC_PATHS.some((p) => path === p || path.startsWith(`${p}/`)) ||
    path.startsWith("/api/stripe/webhook");
  if (path.startsWith("/approve/")) {
    // Customer approval link: token is the credential. Never cache,
    // never leak the URL through a referrer.
    res.headers.set("Cache-Control", "no-store");
    res.headers.set("Referrer-Policy", "no-referrer");
  }
  if (!hasAuthCookie && !isPublic && !path.startsWith("/api/")) {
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

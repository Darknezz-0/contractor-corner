// Auth callback (email confirmation / recovery / magic link).
//
// Two link shapes land here:
// - ?code=… (PKCE): exchange for a session. Needs the code-verifier
//   cookie set when the account was created, so it FAILS when the
//   email link is opened in a different browser/app than signup
//   (common on phones: signup in Chrome, email opens in Gmail's
//   in-app browser). The email is still confirmed server-side by
//   Supabase before redirecting here — only the auto sign-in fails.
//   Rob hit exactly this Dec 16, 2026: "verification didn't work"
//   yet sign-in worked. So a failed exchange is NOT a failed
//   verification: send them to sign-in with a success notice.
// - ?token_hash=…&type=…: verifyOtp needs no verifier cookie and
//   works cross-browser. Supported for when custom email templates
//   (custom SMTP) link here directly with the token hash.

import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const VERIFIED_NOTICE =
  "You're verified — sign in below to get started.";

export async function GET(req: Request) {
  const { searchParams, origin } = new URL(req.url);
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");
  // Recovery links (forgot password) land on the choose-a-new-
  // password page; the email template carries no next param.
  const nextParam =
    searchParams.get("next") ??
    (type === "recovery" ? "/reset-password" : "/jobs");
  // Only allow same-site relative paths.
  const next = nextParam.startsWith("/") && !nextParam.startsWith("//")
    ? nextParam
    : "/jobs";
  const supabase = await createServerSupabaseClient();

  if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      // Supabase email link types: signup, recovery, magiclink,
      // email_change, invite.
      type: type as "signup" | "recovery" | "magiclink" | "email_change" | "invite",
    });
    if (!error) return NextResponse.redirect(`${origin}${next}`);
    // Link already used / expired: if they already have a session,
    // they're verified — let them in. Otherwise friendly notice.
    const { data } = await supabase.auth.getUser();
    if (data.user) return NextResponse.redirect(`${origin}${next}`);
    if (type === "recovery") {
      return NextResponse.redirect(
        `${origin}/forgot-password?error=${encodeURIComponent(
          "That reset link was already used or has expired. Request a fresh one below — the newest link is the one that works.",
        )}`,
      );
    }
    return NextResponse.redirect(
      `${origin}/sign-in?notice=${encodeURIComponent(
        "That link was already used or expired. If you already confirmed your email, just sign in below.",
      )}`,
    );
  }

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(`${origin}${next}`);
    // Exchange failed (usually missing PKCE verifier — link opened
    // in a different browser). Confirmation itself succeeded on
    // Supabase's side before the redirect, so this is a verified
    // user who just needs to sign in, not a failure.
    const { data } = await supabase.auth.getUser();
    if (data.user) return NextResponse.redirect(`${origin}${next}`);
    if (next === "/reset-password") {
      // No session could be made, so the password can't be changed
      // from this link — send them to request a fresh one.
      return NextResponse.redirect(
        `${origin}/forgot-password?error=${encodeURIComponent(
          "That reset link didn't work in this browser. Request a fresh one below and open it on this device.",
        )}`,
      );
    }
    return NextResponse.redirect(
      `${origin}/sign-in?notice=${encodeURIComponent(VERIFIED_NOTICE)}`,
    );
  }

  // Supabase can also land here with error params (expired link).
  const errorCode = searchParams.get("error_code") ?? "";
  if (errorCode.includes("expired") || searchParams.get("error")) {
    if (next === "/reset-password" || type === "recovery") {
      return NextResponse.redirect(
        `${origin}/forgot-password?error=${encodeURIComponent(
          "That reset link was already used or has expired. Request a fresh one below — the newest link is the one that works.",
        )}`,
      );
    }
    return NextResponse.redirect(
      `${origin}/sign-in?notice=${encodeURIComponent(
        "That confirmation link expired. Sign in if you already confirmed, or use Resend below to get a fresh link.",
      )}`,
    );
  }
  return NextResponse.redirect(`${origin}/sign-in`);
}

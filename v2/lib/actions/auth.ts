// Supabase Auth actions — email + password only in this stage.
// No other provider. The auth pages call these; the (auth)/callback
// route handles the email-confirmation / OAuth code exchange.
//
// IMPORTANT: auth failures must NEVER throw out of these actions.
// They are called from plain <form action={...}> server actions, so a
// thrown Error becomes Next's "Application error: a server-side
// exception has occurred" page (seen live Dec 15, 2026, when an
// unconfirmed-email sign-in crashed instead of explaining itself).
// Every failure redirects back to the form with ?error=<message>.

"use server";

import { z } from "zod";
import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { appUrl } from "@/lib/env";
import { logSystemEvent } from "@/lib/system-log";
import { clientIp, takeRateLimit } from "@/lib/rate-limit";
import {
  RESET_LINK_EXPIRED,
  RESET_REQUEST_NOTICE,
  resetErrorMessage,
  validateNewPassword,
} from "@/lib/auth/password-reset";

const emailPasswordRequest = z.object({
  email: z.string().email().max(120),
  // Sign-in must accept any non-empty password attempt; the 8+ rule
  // is enforced by the sign-up form + Supabase, not by crashing here.
  password: z.string().min(1).max(200),
  displayName: z.string().min(1).max(80).optional(),
});

function authErrorMessage(message: string): string {
  const m = (message || "").toLowerCase();
  if (m.includes("email not confirmed")) {
    return "Your email isn't confirmed yet. Open the confirmation email we sent you, tap the link, then sign in. Check spam if you don't see it.";
  }
  if (m.includes("invalid login credentials")) {
    return "That email and password don't match an account. Check both and try again — or create an account if you're new.";
  }
  if (m.includes("already registered") || m.includes("already exists")) {
    return "An account with that email already exists. Sign in instead.";
  }
  if (m.includes("rate limit") || m.includes("too many")) {
    return "Too many tries just now. Wait a few minutes and try again.";
  }
  if (m.includes("password")) {
    return "That password doesn't meet the requirements — use at least 8 characters.";
  }
  // Keep Supabase's message when it is already plain language; never
  // leak anything that looks like a key or token.
  return message || "Something went wrong signing in — please try again.";
}

function fail(path: "/sign-in" | "/sign-up", message: string): never {
  redirect(`${path}?error=${encodeURIComponent(authErrorMessage(message))}`);
}

/**
 * Creates the Auth user. The `accounts` row is made by createAccount.
 * When email confirmation is required there is no session yet, so we
 * send the user to sign-in with a "check your email" notice instead
 * of onboarding (which would bounce them straight back out).
 */
export async function signUp(input: z.infer<typeof emailPasswordRequest>) {
  const parsed = emailPasswordRequest.safeParse(input);
  if (!parsed.success) fail("/sign-up", "Check your name, email, and password and try again.");
  const args = parsed.data;
  const email = args.email.trim().toLowerCase();
  const ipBlocked = await takeRateLimit("signup_ip", await clientIp(), { actorEmail: email });
  if (ipBlocked) fail("/sign-up", ipBlocked);
  const emailBlocked = await takeRateLimit("signup_email", email, { actorEmail: email });
  if (emailBlocked) fail("/sign-up", emailBlocked);
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.auth.signUp({
    email: args.email.trim().toLowerCase(),
    password: args.password,
    options: {
      data: { display_name: args.displayName?.trim() ?? "" },
      emailRedirectTo: `${appUrl()}/callback`,
    },
  });
  if (error) {
    await logSystemEvent({ type: "signup_failed", level: "warn", message: `Signup failed: ${error.message}`, actorEmail: args.email });
    fail("/sign-up", error.message);
  }
  await logSystemEvent({ type: "signup", message: data.session ? "Account created (session started)" : "Account created, confirmation email sent", actorEmail: args.email });
  if (!data.session) {
    redirect(
      `/sign-in?notice=${encodeURIComponent(
        "If that email is new, we sent a confirmation link — tap it, then sign in here. No email after a few minutes (check spam)? That address may already have an account — sign in below instead.",
      )}`,
    );
  }
  redirect("/onboarding");
}

/** Signs in with email + password, then goes to the app shell. */
export async function signIn(input: z.infer<typeof emailPasswordRequest>) {
  const parsed = emailPasswordRequest.safeParse(input);
  if (!parsed.success) fail("/sign-in", "Enter your email and password and try again.");
  const args = parsed.data;
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: args.email.trim().toLowerCase(),
    password: args.password,
  });
  if (error) fail("/sign-in", error.message);
  // Root routes by stage: ready → /jobs, no business → /onboarding.
  redirect("/");
}

/** Signs out and returns to the sign-in page. */
export async function signOut() {
  const supabase = await createServerSupabaseClient();
  await supabase.auth.signOut();
  redirect("/sign-in");
}

/** Re-sends the confirmation email for an unconfirmed account. */
export async function resendConfirmation(input: { email: string }) {
  const email = (input.email ?? "").trim().toLowerCase();
  if (!email.includes("@")) fail("/sign-in", "Enter your email above first, then tap resend.");
  const resendBlocked = await takeRateLimit("reset_email", email, { actorEmail: email });
  if (resendBlocked) fail("/sign-in", resendBlocked);
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.auth.resend({
    type: "signup",
    email,
    options: { emailRedirectTo: `${appUrl()}/callback` },
  });
  if (error) fail("/sign-in", error.message);
  redirect(
    `/sign-in?notice=${encodeURIComponent(
      "If that address still needs confirming, a fresh link is on its way — tap the newest one, then sign in. Nothing arrives? It may already be confirmed — just sign in below.",
    )}`,
  );
}

/**
 * Forgot password: emails a one-time reset link via Supabase
 * (Resend SMTP, support@fieldndesk.com). Anti-enumeration: the same
 * notice comes back whether or not an account exists, and send
 * errors are swallowed into that same notice — only a rate limit is
 * named, since it reveals nothing about the address.
 * The recovery email template links to /callback?token_hash=…&
 * type=recovery (works cross-browser, no PKCE verifier needed);
 * redirectTo covers the PKCE shape if the template ever changes.
 */
export async function requestPasswordReset(input: { email: string }) {
  const email = (input.email ?? "").trim().toLowerCase();
  if (!z.string().email().max(120).safeParse(email).success) {
    redirect(
      `/forgot-password?error=${encodeURIComponent("Enter the email you signed up with.")}`,
    );
  }
  const resetBlocked =
    (await takeRateLimit("reset_email", email, { actorEmail: email })) ??
    (await takeRateLimit("reset_ip", await clientIp(), { actorEmail: email }));
  if (resetBlocked) {
    redirect(`/forgot-password?error=${encodeURIComponent(resetBlocked)}`);
  }
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${appUrl()}/callback?next=/reset-password`,
  });
  await logSystemEvent({ type: "password_reset_requested", level: error ? "warn" : "info", message: error ? `Password reset request error: ${error.message}` : "Password reset email requested", actorEmail: email });
  if (error && /rate limit|too many/i.test(error.message)) {
    redirect(
      `/forgot-password?error=${encodeURIComponent("Too many reset emails just now. Wait a few minutes, then try again — or use the newest link already in your inbox.")}`,
    );
  }
  redirect(`/forgot-password?notice=${encodeURIComponent(RESET_REQUEST_NOTICE)}`);
}

/**
 * Sets the new password. Requires the recovery session the reset
 * link created (via /callback verifyOtp / code exchange). On
 * success the recovery session is signed out and the user signs in
 * fresh with the new password.
 */
export async function updatePassword(input: {
  password: string;
  confirm: string;
}) {
  const invalid = validateNewPassword(input.password ?? "", input.confirm ?? "");
  if (invalid) {
    redirect(`/reset-password?error=${encodeURIComponent(invalid)}`);
  }
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect(`/forgot-password?error=${encodeURIComponent(RESET_LINK_EXPIRED)}`);
  }
  const { error } = await supabase.auth.updateUser({
    password: input.password,
  });
  if (error) {
    redirect(
      `/reset-password?error=${encodeURIComponent(resetErrorMessage(error.message))}`,
    );
  }
  await logSystemEvent({ type: "password_changed", message: "Password changed via reset link", actorEmail: user.email });
  await supabase.auth.signOut();
  redirect(
    `/sign-in?notice=${encodeURIComponent("Your password is updated. Sign in with your new password.")}`,
  );
}

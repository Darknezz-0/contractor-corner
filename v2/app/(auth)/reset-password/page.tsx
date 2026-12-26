import Link from "next/link";
import { updatePassword } from "@/lib/actions/auth";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { RESET_LINK_EXPIRED } from "@/lib/auth/password-reset";
import { LogoFull } from "@/components/ui";
import { PasswordField } from "@/components/password-field";

export const dynamic = "force-dynamic";

// Landing page for the reset email link. The link goes through
// /callback first, which verifies the token and sets a recovery
// session, then redirects here. No session = link already used,
// expired, or opened without the token — show the friendly path
// back to requesting a fresh link instead of a dead form.
export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  let hasSession = false;
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    hasSession = Boolean(user);
  } catch {
    hasSession = false;
  }
  return (
    <main className="auth-page">
      <div className="auth-card">
        <LogoFull className="auth-logo" />
        <h1 className="sr-only">FieldNDesk</h1>
        {hasSession ? (
          <>
            <p className="auth-subtitle">Choose a new password.</p>
            {params.error ? (
              <p className="err-box auth-error" role="alert">
                {params.error}
              </p>
            ) : null}
            <form
              className="auth-form"
              action={async (formData: FormData) => {
                "use server";
                await updatePassword({
                  password: String(formData.get("password") ?? ""),
                  confirm: String(formData.get("confirm") ?? ""),
                });
              }}
            >
              <PasswordField
                id="password"
                name="password"
                label="New password (8+ characters)"
                autoComplete="new-password"
                placeholder="Choose a new password"
                minLength={8}
              />
              <PasswordField
                id="confirm"
                name="confirm"
                label="Type it again"
                autoComplete="new-password"
                placeholder="Same password again"
                minLength={8}
              />
              <button type="submit" className="btn-accent btn-metal-accent auth-submit">
                Save new password
              </button>
            </form>
          </>
        ) : (
          <>
            <p className="auth-subtitle">Reset your password</p>
            <p className="err-box auth-error" role="alert">
              {params.error ?? RESET_LINK_EXPIRED}
            </p>
            <p className="auth-switch">
              <Link href="/forgot-password">Request a fresh reset link</Link>
            </p>
            <p className="auth-switch">
              Remembered it? <Link href="/sign-in">Sign in</Link>
            </p>
          </>
        )}
      </div>
    </main>
  );
}

import Link from "next/link";
import { requestPasswordReset } from "@/lib/actions/auth";
import { LogoFull } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; notice?: string }>;
}) {
  const params = await searchParams;
  return (
    <main className="auth-page">
      <div className="auth-card">
        <LogoFull className="auth-logo" />
        <h1 className="sr-only">FieldNDesk</h1>
        <p className="auth-subtitle">
          Forgot your password? Enter your email and we&apos;ll send a
          link to choose a new one.
        </p>
        {params.notice ? (
          <p className="ok-box auth-error" role="status">
            {params.notice}
          </p>
        ) : null}
        {params.error ? (
          <p className="err-box auth-error" role="alert">
            {params.error}
          </p>
        ) : null}
        <form
          className="auth-form"
          action={async (formData: FormData) => {
            "use server";
            await requestPasswordReset({
              email: String(formData.get("email") ?? ""),
            });
          }}
        >
          <div className="auth-field">
            <label className="label" htmlFor="email">Email</label>
            <input
              className="input auth-input"
              id="email"
              name="email"
              type="email"
              required
              autoComplete="email"
              placeholder="you@yourbusiness.com"
            />
          </div>
          <button type="submit" className="btn-accent btn-metal-accent auth-submit">
            Email me a reset link
          </button>
        </form>
        <p className="auth-switch">
          Remembered it? <Link href="/sign-in">Sign in</Link>
        </p>
        <p className="auth-switch">
          New here? <Link href="/sign-up">Create an account</Link>
        </p>
      </div>
    </main>
  );
}

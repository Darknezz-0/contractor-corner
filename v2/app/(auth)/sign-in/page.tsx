import Link from "next/link";
import { resendConfirmation, signIn } from "@/lib/actions/auth";
import { LogoFull } from "@/components/ui";
import { PasswordField } from "@/components/password-field";

export const dynamic = "force-dynamic";

export default async function SignInPage({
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
        <p className="auth-subtitle">Sign in to your business.</p>
        <p className="trial-note" role="note">
          New here? Your first <strong>2 months free</strong> — full plan,
          no card to start. <Link href="/sign-up">Create an account</Link>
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
            await signIn({
              email: String(formData.get("email") ?? ""),
              password: String(formData.get("password") ?? ""),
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
          <PasswordField
            id="password"
            name="password"
            label="Password"
            autoComplete="current-password"
            placeholder="Your password"
          />
          <p className="auth-forgot">
            <Link href="/forgot-password">Forgot password?</Link>
          </p>
          <button type="submit" className="btn-accent btn-metal-accent auth-submit">
            Sign in
          </button>
        </form>
        <details className="auth-resend">
          <summary>
            Didn&apos;t get the confirmation email?{" "}
            <span className="auth-resend-link">Resend</span>
          </summary>
          <form
            className="auth-resend-form"
            action={async (formData: FormData) => {
              "use server";
              await resendConfirmation({ email: String(formData.get("resendEmail") ?? "") });
            }}
          >
            <div className="auth-field">
              <label className="label" htmlFor="resendEmail">Email</label>
              <input
                className="input auth-input"
                id="resendEmail"
                name="resendEmail"
                type="email"
                required
                autoComplete="email"
                placeholder="Your email"
              />
            </div>
            <button type="submit" className="btn-ghost auth-resend-submit">
              Resend confirmation email
            </button>
          </form>
        </details>
        <p className="auth-switch">
          New here? <Link href="/sign-up">Create an account</Link>
        </p>
        <p className="auth-switch" style={{ fontSize: 12 }}>
          <Link href="/privacy">Privacy Policy</Link> · <Link href="/terms">Terms of Service</Link> · <Link href="/disclaimer">Legal Disclaimer</Link> · <Link href="/cookies">Cookie Policy</Link> · <Link href="/acceptable-use">Acceptable Use</Link> · <Link href="/dpa">Data Processing Addendum</Link> · <Link href="/subprocessors">Subprocessors</Link> · <Link href="/dmca">Copyright / DMCA</Link> · <Link href="/accessibility">Accessibility</Link>
        </p>
      </div>
    </main>
  );
}

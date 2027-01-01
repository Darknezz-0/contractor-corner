import Link from "next/link";
import { signUp } from "@/lib/actions/auth";
import { LogoFull } from "@/components/ui";
import { PasswordField } from "@/components/password-field";

export const dynamic = "force-dynamic";

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  return (
    <main className="auth-page">
      <div className="auth-card">
        <LogoFull className="auth-logo" />
        <h1 className="sr-only">FieldNDesk</h1>
        <p className="auth-subtitle">
          Create your account. We&apos;ll email you a confirmation link —
          check your inbox after signing up.
        </p>
        <p className="trial-note" role="note">
          Your first <strong>2 months free</strong> — full plan, no card to
          start. After setup, turn it on in one tap under Setup → Subscription & Billing.
          After that it&apos;s $49.99/month, or stay on the free plan
          (4 jobs a month).
        </p>
        {params.error ? (
          <p className="err-box auth-error" role="alert">
            {params.error}
          </p>
        ) : null}
        <form
          className="auth-form"
          action={async (formData: FormData) => {
            "use server";
            await signUp({
              email: String(formData.get("email") ?? ""),
              password: String(formData.get("password") ?? ""),
              displayName: String(formData.get("displayName") ?? ""),
            });
          }}
        >
          <div className="auth-field">
            <label className="label" htmlFor="displayName">Your name</label>
            <input
              className="input auth-input"
              id="displayName"
              name="displayName"
              type="text"
              required
              maxLength={80}
              autoComplete="name"
              placeholder="Your name"
            />
          </div>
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
            label="Password (8+ characters)"
            autoComplete="new-password"
            placeholder="Choose a password"
            minLength={8}
          />
          <button type="submit" className="btn-accent btn-metal-accent auth-submit">
            Create account
          </button>
        </form>
        <p className="auth-switch">
          Already have an account? <Link href="/sign-in">Sign in</Link>
        </p>
        <p className="auth-switch" style={{ fontSize: 12 }}>
          <Link href="/privacy">Privacy Policy</Link> · <Link href="/terms">Terms of Service</Link> · <Link href="/disclaimer">Legal Disclaimer</Link> · <Link href="/cookies">Cookie Policy</Link> · <Link href="/acceptable-use">Acceptable Use</Link> · <Link href="/dpa">Data Processing Addendum</Link> · <Link href="/subprocessors">Subprocessors</Link> · <Link href="/dmca">Copyright / DMCA</Link> · <Link href="/accessibility">Accessibility</Link>
        </p>
      </div>
    </main>
  );
}

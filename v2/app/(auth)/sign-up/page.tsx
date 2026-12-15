import Link from "next/link";
import { signUp } from "@/lib/actions/auth";
import { LogoFull } from "@/components/ui";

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
        <h1 className="sr-only">Field-N-Desk</h1>
        <p className="auth-subtitle">
          Create your account. If email confirmation is turned on for this
          project, check your inbox after signing up.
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
          <div className="auth-field">
            <label className="label" htmlFor="password">Password (8+ characters)</label>
            <input
              className="input auth-input"
              id="password"
              name="password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              placeholder="Choose a password"
            />
          </div>
          <button type="submit" className="btn-accent btn-metal-accent auth-submit">
            Create account
          </button>
        </form>
        <p className="auth-switch">
          Already have an account? <Link href="/sign-in">Sign in</Link>
        </p>
      </div>
    </main>
  );
}

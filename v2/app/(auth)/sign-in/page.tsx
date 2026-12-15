import Link from "next/link";
import { signIn } from "@/lib/actions/auth";
import { LogoFull } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  return (
    <main className="auth-page">
      <div className="auth-card">
        <LogoFull className="auth-logo" />
        <h1 className="auth-title">
          <span className="text-metal-silver">Field</span><span className="gold-text">-N-</span><span className="text-metal-silver">Desk</span>
        </h1>
        <p className="auth-subtitle">Sign in to your business.</p>
        {params.error ? (
          <p className="err-box auth-error" role="alert">
            That sign-in didn&apos;t work — please try again.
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
          <div className="auth-field">
            <label className="label" htmlFor="password">Password</label>
            <input
              className="input auth-input"
              id="password"
              name="password"
              type="password"
              required
              autoComplete="current-password"
              placeholder="Your password"
            />
          </div>
          <button type="submit" className="btn-gold btn-metal-gold auth-submit">
            Sign in
          </button>
        </form>
        <p className="auth-switch">
          New here? <Link href="/sign-up">Create an account</Link>
        </p>
      </div>
    </main>
  );
}

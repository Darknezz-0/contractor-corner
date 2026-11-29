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
    <main>
      <LogoFull />
      <h1 className="center" style={{ marginTop: "0.75rem" }}>Contractor Corner</h1>
      <p className="muted center">Sign in to your business.</p>
      {params.error ? (
        <p className="error">That sign-in didn&apos;t work — please try again.</p>
      ) : null}
      <form
        action={async (formData: FormData) => {
          "use server";
          await signIn({
            email: String(formData.get("email") ?? ""),
            password: String(formData.get("password") ?? ""),
          });
        }}
      >
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" required autoComplete="email" />
        <label htmlFor="password">Password</label>
        <input
          id="password"
          name="password"
          type="password"
          required
          autoComplete="current-password"
        />
        <p>
          <button type="submit">Sign in</button>
        </p>
      </form>
      <p className="muted">
        New here? <Link href="/sign-up">Create an account</Link>
      </p>
    </main>
  );
}

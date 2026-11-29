import Link from "next/link";
import { redirect } from "next/navigation";
import { signUp } from "@/lib/actions/auth";
import { LogoFull } from "@/components/ui";

export const dynamic = "force-dynamic";

export default function SignUpPage() {
  return (
    <main>
      <LogoFull />
      <h1 className="center" style={{ marginTop: "0.75rem" }}>Contractor Corner</h1>
      <p className="muted center">
        Create your account. If email confirmation is turned on for this
        project, check your inbox after signing up.
      </p>
      <form
        action={async (formData: FormData) => {
          "use server";
          await signUp({
            email: String(formData.get("email") ?? ""),
            password: String(formData.get("password") ?? ""),
            displayName: String(formData.get("displayName") ?? ""),
          });
          redirect("/onboarding");
        }}
      >
        <label htmlFor="displayName">Your name</label>
        <input id="displayName" name="displayName" type="text" required maxLength={80} />
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" required autoComplete="email" />
        <label htmlFor="password">Password (8+ characters)</label>
        <input
          id="password"
          name="password"
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
        />
        <p>
          <button type="submit">Create account</button>
        </p>
      </form>
      <p className="muted">
        Already have an account? <Link href="/sign-in">Sign in</Link>
      </p>
    </main>
  );
}

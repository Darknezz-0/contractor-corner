import { redirect } from "next/navigation";
import { getSession } from "@/lib/actions/session";
import { Landing } from "@/components/landing";

export const dynamic = "force-dynamic";

/**
 * Root: signed-in users go to the app; everyone else gets the public
 * landing page (Dec 25, 2026 — previously bounced straight to sign-in).
 */
export default async function HomePage() {
  const session = await getSession().catch(() => null);
  if (session?.stage === "ready") redirect("/jobs");
  if (session?.stage === "no_business") redirect("/onboarding");
  return <Landing />;
}

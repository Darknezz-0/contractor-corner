import { redirect } from "next/navigation";
import { getSession } from "@/lib/actions/session";

export const dynamic = "force-dynamic";

/** Root: send authed users to the app, everyone else to sign-in. */
export default async function HomePage() {
  const session = await getSession().catch(() => null);
  if (session?.stage === "ready") redirect("/jobs");
  if (session?.stage === "no_business") redirect("/onboarding");
  redirect("/sign-in");
}

import { OnboardingClient } from "@/components/onboarding";

export const dynamic = "force-dynamic";

/**
 * Onboarding — deliberately OUTSIDE the (app) route group so the
 * authed shell's stage redirects can't block it: a signed-in user
 * with no account / no business lands here, and a ready user with
 * ?advisor=1 sees the Advisor questionnaire instead of /jobs.
 */
export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ advisor?: string }>;
}) {
  const params = await searchParams;
  return <OnboardingClient advisor={params.advisor === "1"} />;
}

import { redirect } from "next/navigation";
import { getSession } from "@/lib/actions/session";
import { getState } from "@/lib/actions/state";
import { AppShell } from "@/components/shell";
import { isPlatformAdmin } from "@/lib/actions/admin";

export const dynamic = "force-dynamic";

/**
 * Authed shell. Guards the session stages, then hands the business
 * name / member / role to the client shell (sticky header, "N to
 * sync" badge, bottom nav). If the workspace itself can't load yet
 * (e.g. Supabase isn't configured), the shell still renders from the
 * session so the tab pages can show the clear error.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession().catch(() => null);
  if (!session || session.stage === "no_account") redirect("/sign-in");
  if (session.stage === "no_business") redirect("/onboarding");
  const [state, platformAdmin] = await Promise.all([
    getState().catch(() => null),
    isPlatformAdmin().catch(() => false),
  ]);
  return (
    <AppShell
      businessName={state?.businessName ?? session.businessName}
      trade={state?.trade ?? ""}
      accountName={state?.accountName ?? session.accountName}
      role={state?.role ?? session.role ?? "office"}
      features={state?.features}
      isSolo={state?.isSolo}
      isPlatformAdmin={platformAdmin}
      trial={
        state
          ? {
              inTrial: state.inTrial,
              trialStartedAt: state.trialStartedAt,
              trialEndsAt: state.trialEndsAt,
              subscriptionStatus: state.subscriptionStatus,
            }
          : undefined
      }
    >
      {children}
    </AppShell>
  );
}

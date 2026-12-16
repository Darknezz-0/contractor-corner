// Money tab — office only. Field logins are redirected to Jobs here
// on the server (the tab is also hidden in the shell, and
// getDashboard returns no money figures to field accounts), so the
// books never reach a field client.
import { redirect } from "next/navigation";
import { getSession } from "@/lib/actions/session";
import { getState } from "@/lib/actions/state";
import { MoneyView } from "@/components/money";

export const dynamic = "force-dynamic";

export default async function MoneyPage() {
  const session = await getSession().catch(() => null);
  if (session?.role === "field") redirect("/jobs");
  const state = await getState().catch(() => null);
  if (state && state.features.moneyView === false) redirect("/jobs");
  return <MoneyView />;
}

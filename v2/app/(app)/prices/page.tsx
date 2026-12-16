// Prices tab — office only. Field logins are redirected to Jobs here
// on the server (the tab is also hidden in the shell, and
// getPriceBook returns item names with prices zeroed to field
// accounts so the job-page picker still works without showing money).
import { redirect } from "next/navigation";
import { getSession } from "@/lib/actions/session";
import { getState } from "@/lib/actions/state";
import { PricesView } from "@/components/prices";

export const dynamic = "force-dynamic";

export default async function PricesPage() {
  const session = await getSession().catch(() => null);
  if (session?.role === "field") redirect("/jobs");
  const state = await getState().catch(() => null);
  if (state && state.features.priceBook === false) redirect("/jobs");
  return <PricesView />;
}

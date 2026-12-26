// Deploy-safety kill switches (Dec 26, 2026). Server-only env flags so
// a misbehaving feature can be turned off in Vercel without a redeploy
// of new code (env change + redeploy of the same build, or instant
// rollback — see deploy-rollback.md).
//
// Convention: FLAG_<NAME>=off (or false/0/no) turns a feature OFF.
// Anything else, including unset, leaves it ON — these are kill
// switches for features that are already live, not launch gates.
// Never expose flags to the browser; check them in server actions.

export type KillSwitch = "billing_checkout" | "admin_refunds" | "advisor_model";

type EnvLike = Record<string, string | undefined>;

export function featureEnabled(
  name: KillSwitch,
  env: EnvLike = process.env,
): boolean {
  const raw = env[`FLAG_${name.toUpperCase()}`]?.trim().toLowerCase();
  if (raw === undefined || raw === "") return true;
  return !(raw === "off" || raw === "false" || raw === "0" || raw === "no");
}

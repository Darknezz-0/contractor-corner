import { NextResponse } from "next/server";
import { adminDb } from "@/lib/db/helpers";

// Daily trial reminders (14 / 3 / 0 days left). Sends via Resend when
// RESEND_API_KEY is set; no-ops cleanly until then. Protected by
// CRON_SECRET when set (Vercel Cron sends it as Bearer).
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return NextResponse.json({ sent: 0, reason: "resend_not_configured" });
  const admin = adminDb();
  const now = Date.now();
  const { data: workspaces } = await admin
    .from("workspaces")
    .select("id, business_name, trial_ends_at, owner_account_id, subscription_status")
    .not("trial_ends_at", "is", null);
  let sent = 0;
  for (const ws of workspaces ?? []) {
    if (ws.subscription_status === "active") continue;
    const days = Math.ceil((new Date(ws.trial_ends_at).getTime() - now) / 86400000);
    if (![14, 3, 0].includes(days)) continue;
    const { data: owner } = await admin.auth.admin.getUserById(ws.owner_account_id);
    const email = owner?.user?.email;
    if (!email) continue;
    const when = days === 0 ? "today" : `in ${days} days`;
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: "FieldNDesk <support@fieldndesk.com>",
        to: [email],
        subject: `Your FieldNDesk free trial ends ${when}`,
        text: `Hi ${ws.business_name ?? "there"},\n\nYour free 2 months of FieldNDesk ends ${when}. After that your account returns to the free plan (4 jobs a month) and your records stay saved and exportable.\n\nTo keep full access, open FieldNDesk → Setup → Billing and subscribe: $49.99/month or $499/year billed annually. No charge happens unless you subscribe.\n\nQuestions? Reply to this email.\n\nFieldNDesk`,
      }),
    });
    if (res.ok) sent++;
  }
  return NextResponse.json({ sent });
}

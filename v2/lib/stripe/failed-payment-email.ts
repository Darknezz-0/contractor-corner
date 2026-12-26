// Failed-payment email to the business owner (Dec 26, 2026), sent
// from the invoice.payment_failed webhook via Resend — same sender
// and pattern as the trial reminders. Best-effort: never throws, so a
// mail problem can't fail the webhook (Stripe dedupe means a failed
// delivery would not be retried into a second email anyway).
// No-ops cleanly until RESEND_API_KEY is set in Vercel.

import { createServiceSupabaseClient } from "@/lib/supabase/server";
import { appUrl } from "@/lib/env";
import { logSystemEvent } from "@/lib/system-log";
import { failedPaymentEmail } from "./billing-lifecycle";
import { getWorkspaceSubscription } from "./subscriptions";

export async function sendFailedPaymentEmail(args: {
  workspaceId: number;
  amountDueCents: number | null;
  currency?: string;
  nextAttemptAt: string | null;
}): Promise<{ sent: boolean; reason?: string }> {
  try {
    const admin = createServiceSupabaseClient();
    const { data: ws } = await admin
      .from("workspaces")
      .select("business_name, owner_account_id")
      .eq("id", args.workspaceId)
      .maybeSingle();
    const businessName =
      (ws as { business_name?: string | null } | null)?.business_name ?? null;
    const ownerId = (ws as { owner_account_id?: string | null } | null)
      ?.owner_account_id;
    if (!ownerId) return { sent: false, reason: "no_owner" };
    const { data: owner } = await admin.auth.admin.getUserById(ownerId);
    const email = owner?.user?.email;
    if (!email) return { sent: false, reason: "no_owner_email" };

    const sub = await getWorkspaceSubscription(args.workspaceId);
    const { subject, text } = failedPaymentEmail({
      businessName,
      amountDueCents: args.amountDueCents,
      currency: args.currency,
      paidThrough: sub.paidThrough,
      nextAttemptAt: args.nextAttemptAt,
      appUrl: appUrl(),
    });

    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) {
      await logSystemEvent({
        type: "payment_failed",
        level: "warn",
        message:
          "Subscription payment failed; failed-payment email not sent (RESEND_API_KEY not configured)",
        actorEmail: email,
        workspaceId: args.workspaceId,
        businessName,
      });
      return { sent: false, reason: "resend_not_configured" };
    }
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "FieldNDesk <support@fieldndesk.com>",
        to: [email],
        subject,
        text,
      }),
    });
    await logSystemEvent({
      type: "payment_failed",
      level: "warn",
      message: res.ok
        ? "Subscription payment failed; update-your-card email sent to owner"
        : `Subscription payment failed; update-your-card email failed (Resend ${res.status})`,
      actorEmail: email,
      workspaceId: args.workspaceId,
      businessName,
    });
    return res.ok ? { sent: true } : { sent: false, reason: `resend_${res.status}` };
  } catch (e) {
    console.error(
      "[billing] failed-payment email error:",
      e instanceof Error ? e.message : e,
    );
    return { sent: false, reason: "error" };
  }
}

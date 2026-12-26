// POST /api/stripe/checkout — creates a Stripe Checkout session for
// the contractor's own $49.99/mo (or $499/yr billed annually) test plan (office + owner only).
// Returns { url } — the frontend redirects the browser there.
// The subscription itself is recorded by the webhook, not here.

import { NextResponse } from "next/server";
import {
  requireOffice,
  requireSess,
  getAuthAccount,
  workspaceTrialEndsAt,
} from "@/lib/db/session";
import { createCheckoutSession } from "@/lib/stripe/subscriptions";
import { stripeCheckoutMissing } from "@/lib/stripe/client";
import {
  isBillingConfigError,
  paymentsNotOpenMessage,
} from "@/lib/stripe/billing-message";
import { workspaceInTrial } from "@/lib/db/session";

export async function POST(req: Request) {
  let sess;
  try {
    sess = await requireSess();
    requireOffice(sess);
    if (!sess.isOwner) {
      return NextResponse.json(
        { error: "Only the business owner can start the subscription." },
        { status: 403 },
      );
    }
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Sign in first." },
      { status: 401 },
    );
  }
  try {
    const body = await req.json().catch(() => ({}));
    const plan = body?.plan === "annual" ? "annual" : "monthly";
    const missing = stripeCheckoutMissing(plan);
    if (missing.length > 0) {
      console.error(
        `[billing] checkout API blocked: missing env ${missing.join(", ")} (workspace ${sess.wsId}, plan ${plan})`,
      );
      return NextResponse.json(
        {
          error: paymentsNotOpenMessage({
            inTrial: workspaceInTrial(sess.workspace),
            trialEndsAt: workspaceTrialEndsAt(sess.workspace),
          }),
        },
        { status: 503 },
      );
    }
    const { userEmail } = await getAuthAccount();
    const { url, sessionId } = await createCheckoutSession({
      workspaceId: sess.wsId,
      businessName: sess.workspace.business_name,
      email: userEmail ?? "",
      plan,
      trialEndsAt: workspaceTrialEndsAt(sess.workspace),
    });
    if (!url) {
      return NextResponse.json(
        { error: "Stripe did not return a Checkout page — please try again." },
        { status: 500 },
      );
    }
    return NextResponse.json({ url, sessionId });
  } catch (e) {
    console.error(
      `[billing] checkout API failed (workspace ${sess.wsId}):`,
      e instanceof Error ? e.message : e,
    );
    return NextResponse.json(
      {
        error: isBillingConfigError(e)
          ? paymentsNotOpenMessage({
              inTrial: workspaceInTrial(sess.workspace),
              trialEndsAt: workspaceTrialEndsAt(sess.workspace),
            })
          : "Checkout didn't open — please try again in a minute.",
      },
      { status: 500 },
    );
  }
}

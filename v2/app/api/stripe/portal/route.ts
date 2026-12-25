// POST /api/stripe/portal — creates a Stripe billing-portal session
// (card update / cancel, test mode). Office + owner only.
// Returns { url } — the frontend redirects the browser there.

import { NextResponse } from "next/server";
import { requireOffice, requireSess } from "@/lib/db/session";
import { createPortalSession } from "@/lib/stripe/subscriptions";

export async function POST() {
  let sess;
  try {
    sess = await requireSess();
    requireOffice(sess);
    if (!sess.isOwner) {
      return NextResponse.json(
        { error: "Only the business owner can open billing." },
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
    const { url } = await createPortalSession({ workspaceId: sess.wsId });
    return NextResponse.json({ url });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Could not open billing." },
      { status: 500 },
    );
  }
}

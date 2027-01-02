// Customer email through Resend (verified fieldndesk.com domain,
// RESEND_API_KEY in Vercel). Draft-and-approve only: callers send
// after an explicit office tap, never on a schedule. Returns a
// result instead of throwing so the UI can offer copyable text.

export async function sendCustomerEmail(args: {
  to: string;
  subject: string;
  text: string;
  businessName: string;
}): Promise<{ sent: boolean; reason?: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { sent: false, reason: "not_configured" };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(args.to.trim())) {
    return { sent: false, reason: "bad_email" };
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: `${args.businessName || "FieldNDesk"} via FieldNDesk <support@fieldndesk.com>`,
        to: [args.to.trim()],
        subject: args.subject,
        text: args.text,
      }),
    });
    return res.ok ? { sent: true } : { sent: false, reason: `resend_${res.status}` };
  } catch {
    return { sent: false, reason: "send_failed" };
  }
}

export function appOrigin(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? "https://fieldndesk.com").replace(/\/$/, "");
}

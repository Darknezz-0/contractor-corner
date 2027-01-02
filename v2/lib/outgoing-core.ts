// Pure helpers for draft-and-approve outgoing work (MyCo verdict,
// Jan 2, 2027): voice-invoice parsing, follow-up wording, sanity
// flags. No I/O here so tests can pin the behavior. Deterministic
// parsing only — ambiguous customer/amount is surfaced to the office
// as a picker, never guessed.

export interface VoiceCustomer {
  id: number;
  name: string;
  email: string;
  phone: string;
}

export interface VoiceParse {
  totalCents: number | null;
  materialsCents: number | null;
  description: string;
  /** Customers whose name (or first name) appears in the words. */
  matches: VoiceCustomer[];
}

const AMOUNT_RE = /\$\s?([\d,]+(?:\.\d{1,2})?)|([\d,]+(?:\.\d{1,2})?)\s*(?:dollars|bucks)\b/gi;

function amountsIn(text: string): { cents: number; index: number; raw: string }[] {
  const out: { cents: number; index: number; raw: string }[] = [];
  for (const m of text.matchAll(AMOUNT_RE)) {
    const n = Number((m[1] ?? m[2] ?? "").replace(/,/g, ""));
    if (Number.isFinite(n) && n > 0) {
      out.push({ cents: Math.round(n * 100), index: m.index ?? 0, raw: m[0] });
    }
  }
  return out;
}

/**
 * Parse "Send Cheryl an invoice for $400 for deck repair, materials
 * $120 lumber" into total, optional materials amount, a description,
 * and candidate customers. The largest amount is the total unless a
 * materials amount is named; a named materials amount smaller than
 * the total is split out, the remainder is shown (never silently
 * invented — the approval card labels it for confirmation).
 */
export function parseVoiceInvoice(text: string, customers: VoiceCustomer[]): VoiceParse {
  const clean = text.trim();
  const amounts = amountsIn(clean);
  let materialsCents: number | null = null;
  let totalCents: number | null = null;

  const materialsMatch = clean.match(
    /materials?(?:\s+(?:were|was|are|is|cost|at))?\s*(?:\$\s?([\d,]+(?:\.\d{1,2})?)|([\d,]+(?:\.\d{1,2})?)\s*(?:dollars|bucks))/i,
  );
  if (materialsMatch) {
    const n = Number((materialsMatch[1] ?? materialsMatch[2] ?? "").replace(/,/g, ""));
    if (Number.isFinite(n) && n > 0) materialsCents = Math.round(n * 100);
  }
  const others = amounts.filter((a) => a.cents !== materialsCents);
  if (others.length > 0) {
    totalCents = Math.max(...others.map((a) => a.cents));
  } else if (amounts.length > 0 && materialsCents === null) {
    totalCents = amounts[0].cents;
  }
  if (materialsCents !== null && totalCents === null) {
    // Only one amount spoken and it was labeled materials: that is
    // the total until the office splits it on the card.
    totalCents = materialsCents;
    materialsCents = null;
  }
  if (materialsCents !== null && totalCents !== null && materialsCents >= totalCents) {
    // Materials can't swallow the whole invoice; treat the single
    // amount as the total and let the office split it on the card.
    materialsCents = null;
  }

  const lower = ` ${clean.toLowerCase()} `;
  const fullMatches = customers.filter((c) => {
    const name = c.name.trim().toLowerCase();
    return name.length > 0 && lower.includes(name);
  });
  const matches =
    fullMatches.length > 0
      ? fullMatches
      : customers.filter((c) => {
          const first = c.name.trim().toLowerCase().split(/\s+/)[0] ?? "";
          return (
            first.length >= 3 &&
            new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(lower)
          );
        });

  // Description: words after "for" that aren't the amount/customer,
  // else a plain fallback the office edits on the card.
  let description = "";
  const forMatch = clean.match(/\bfor\s+(.+)$/i);
  if (forMatch) {
    description = forMatch[1]
      .replace(AMOUNT_RE, "")
      .replace(/materials?.*$/i, "")
      .replace(/\s+/g, " ")
      .replace(/^[\s,.-]+|[\s,.-]+$/g, "")
      .trim();
  }
  if (!description || /^(an?\s+)?invoice$/i.test(description)) {
    description = "Work completed";
  }
  description = description.charAt(0).toUpperCase() + description.slice(1);
  return { totalCents, materialsCents, description, matches };
}

/** Sanity flag for the approval card; a warning, never a block. */
export function amountSanityFlag(
  totalCents: number,
  customerAverageCents: number | null,
): string | null {
  if (totalCents >= 500_000) {
    return "That's $5,000 or more — double-check the amount before sending.";
  }
  if (
    customerAverageCents !== null &&
    customerAverageCents > 0 &&
    totalCents > customerAverageCents * 3
  ) {
    return "That's over 3× this customer's usual invoice — double-check the amount.";
  }
  return null;
}

export function followupWording(args: {
  kind: "quote" | "invoice";
  firstName: string;
  businessName: string;
  jobTitle: string;
  amountText: string;
  docNumber: string;
  approvalUrl?: string | null;
}): { subject: string; body: string } {
  const first = args.firstName || "there";
  const biz = args.businessName || "us";
  if (args.kind === "quote") {
    const lines = [
      `Hi ${first}, this is ${biz}. Just checking in on your estimate ${args.docNumber} for "${args.jobTitle}" (${args.amountText}).`,
      "",
      args.approvalUrl
        ? `You can review and approve it here: ${args.approvalUrl}`
        : "Happy to walk through it or adjust anything — just reply here.",
      "",
      "No pressure either way — a quick yes or no helps us plan the schedule.",
      "",
      `Thanks,\n${biz}`,
    ];
    return { subject: `Checking in on your estimate ${args.docNumber}`, body: lines.join("\n") };
  }
  const lines = [
    `Hi ${first}, this is ${biz}. Friendly reminder that invoice ${args.docNumber} for "${args.jobTitle}" has a balance of ${args.amountText}.`,
    "",
    "You can pay us directly by cash, check, or the payment app we discussed. If you've already paid, please disregard this — and thank you!",
    "",
    `Thanks,\n${biz}`,
  ];
  return { subject: `Reminder: invoice ${args.docNumber} balance ${args.amountText}`, body: lines.join("\n") };
}

/** Stale = surfaced for a suggested follow-up, never auto-sent. */
export const FOLLOWUP_STALE_DAYS = 3;
export const FOLLOWUP_SUPPRESS_DAYS = 7;

export function isStale(createdAtIso: string, nowMs: number): boolean {
  const t = new Date(createdAtIso).getTime();
  return Number.isFinite(t) && nowMs - t >= FOLLOWUP_STALE_DAYS * 86_400_000;
}

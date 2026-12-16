// Money + date helpers. Money is integer cents everywhere; no floats for
// money. `qty` is numeric (fractional hours allowed); line totals are
// round(qty * unitPriceCents) per line, then summed — same as v2.

export function dollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/** "YYYY-MM" for a Date in the business timezone (America/Chicago). */
export function monthPrefixChicago(d: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}`;
}

/** "YYYY-MM-DD" for a Date in the business timezone (America/Chicago). */
export function todayStrChicago(d = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** "YYYY-MM" prefix of a "YYYY-MM-DD" date string (paid_date etc.). */
export function monthPrefixOfDate(dateStr: string): string {
  return dateStr.slice(0, 7);
}

/**
 * Strips dollar amounts out of free text (job-history details like
 * "Payment of $250.00 on INV-1001") before it reaches a field-role
 * client — field sees the work, never the money.
 */
export function redactMoneyText(text: string): string {
  return text.replace(/\$[\d,]+(?:\.\d{1,2})?/g, "—");
}

export function statusLabel(s: string): string {
  return s.replace("_", " ");
}

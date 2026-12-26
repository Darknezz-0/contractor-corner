// Cookie consent choice (pure helpers). Privacy-safe default: no
// analytics until the visitor explicitly accepts. Declining (or not
// choosing yet) keeps the app fully working — only Google Analytics
// is gated; essential sign-in cookies are unaffected.

export const COOKIE_CONSENT_KEY = "fnd-cookie-consent";
export type CookieConsent = "accepted" | "declined";

/** Anything other than the two stored values means "not chosen yet". */
export function parseCookieConsent(raw: string | null | undefined): CookieConsent | null {
  return raw === "accepted" || raw === "declined" ? raw : null;
}

/** Analytics may load only on an explicit accept. */
export function analyticsAllowed(consent: CookieConsent | null): boolean {
  return consent === "accepted";
}

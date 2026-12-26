"use client";

// Cookie consent banner + Google Analytics gate (Dec 26, 2026).
// Privacy-safe default: GA4 does not load at all until the visitor
// taps Accept. Decline keeps the whole app working; only analytics
// stays off. The choice is remembered on this device and can be
// changed anytime from the Cookie Policy page.

import { useEffect, useState } from "react";
import Script from "next/script";
import {
  analyticsAllowed,
  COOKIE_CONSENT_KEY,
  parseCookieConsent,
  type CookieConsent,
} from "@/lib/cookie-consent";

const GA_ID = "G-YFDN00VLMK";

export function CookieConsentBanner() {
  // undefined = not read yet (render nothing, no flash for returning
  // visitors who already chose).
  const [consent, setConsent] = useState<CookieConsent | null | undefined>(undefined);
  useEffect(() => {
    try {
      setConsent(parseCookieConsent(window.localStorage.getItem(COOKIE_CONSENT_KEY)));
    } catch {
      setConsent(null);
    }
  }, []);

  const choose = (choice: CookieConsent) => {
    setConsent(choice);
    try {
      window.localStorage.setItem(COOKIE_CONSENT_KEY, choice);
    } catch {
      // Storage unavailable: the choice still holds for this visit.
    }
  };

  return (
    <>
      {analyticsAllowed(consent ?? null) && (
        <>
          <Script src={`https://www.googletagmanager.com/gtag/js?id=${GA_ID}`} strategy="afterInteractive" />
          <Script id="google-analytics" strategy="afterInteractive">
            {`window.dataLayer = window.dataLayer || []; function gtag(){dataLayer.push(arguments);} gtag('js', new Date()); gtag('config', '${GA_ID}');`}
          </Script>
        </>
      )}
      {consent === null && (
        <div className="cookie-banner" role="region" aria-label="Cookie choices">
          <p className="cookie-banner-text">
            We use essential cookies to keep you signed in. With your OK we also use
            Google Analytics to see how FieldNDesk is used. Declining changes nothing
            about how the app works.{" "}
            <a href="/cookies">Cookie Policy</a>
          </p>
          <div className="cookie-banner-actions">
            <button type="button" className="btn-ghost cookie-banner-btn" onClick={() => choose("declined")}>
              Decline analytics
            </button>
            <button type="button" className="btn-accent cookie-banner-btn" onClick={() => choose("accepted")}>
              Accept analytics
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** Change-your-mind control for the Cookie Policy page. */
export function CookieChoiceReset() {
  const [consent, setConsent] = useState<CookieConsent | null | undefined>(undefined);
  useEffect(() => {
    try {
      setConsent(parseCookieConsent(window.localStorage.getItem(COOKIE_CONSENT_KEY)));
    } catch {
      setConsent(null);
    }
  }, []);
  const choose = (choice: CookieConsent) => {
    setConsent(choice);
    try {
      window.localStorage.setItem(COOKIE_CONSENT_KEY, choice);
    } catch {
      // Storage unavailable: the choice still holds for this visit.
    }
  };
  if (consent === undefined) return null;
  return (
    <div style={{ marginTop: "1.5rem" }}>
      <p style={{ margin: "0 0 0.5rem" }}>
        Your analytics choice on this device:{" "}
        <strong>
          {consent === "accepted" ? "accepted" : consent === "declined" ? "declined" : "not chosen yet"}
        </strong>
        .
      </p>
      <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
        <button type="button" className="btn-ghost" style={{ padding: "0.6rem 1rem", borderRadius: 10 }} onClick={() => choose("declined")}>
          Decline analytics
        </button>
        <button type="button" className="btn-accent" style={{ padding: "0.6rem 1rem", borderRadius: 10 }} onClick={() => choose("accepted")}>
          Accept analytics
        </button>
      </div>
      <p style={{ margin: "0.5rem 0 0", fontSize: "0.9rem" }}>
        A change takes full effect on your next visit. Declining never affects sign-in or any app feature.
      </p>
    </div>
  );
}

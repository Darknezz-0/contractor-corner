"use client";

// Punch List Pete chat bubble — PUBLIC pages only (Rob, Dec 28, 2026).
// Never on signed-in app screens: no customer jobs, money, or
// account data anywhere near a third-party chat widget.
// Allowlist, not blocklist: a new app route gets no bubble by default.
//
// Animated avatar (Rob, Dec 29, 2026): Botpress webchat v3.6 renders
// in the page DOM with documented classes (.bpFab, .bpFabImage,
// .bpHeaderContentAvatarImage, .bpMessageAvatarImage) and exposes
// webchat:opened / webchat:closed / message events on window.botpress.
// There is no typing event in the embed API (React library only), so
// typing is detected from the typing-indicator element in the DOM.
// Animations are transform/opacity only, friendly amber/teal that reads on light and dark, loosely FieldNDesk gold, and fully
// disabled under prefers-reduced-motion.
import { useEffect } from "react";
import { usePathname } from "next/navigation";

export const TINKER_PUBLIC_PATHS = new Set([
  "/",
  "/pricing",
  "/help",
  // Legal pages
  "/privacy",
  "/terms",
  "/disclaimer",
  "/cookies",
  "/acceptable-use",
  "/dpa",
  "/subprocessors",
  "/dmca",
  "/accessibility",
]);

export function isTinkerPublicPath(pathname: string | null): boolean {
  return pathname !== null && TINKER_PUBLIC_PATHS.has(pathname);
}

const AVATAR_ANIMATION_CSS = `
@keyframes fnd-bot-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}
@keyframes fnd-bot-talk{0%,100%{transform:translateY(0) scale(1)}30%{transform:translateY(-2px) scale(1.06)}60%{transform:translateY(1px) scale(.98)}}
@keyframes fnd-bot-ring{0%{box-shadow:0 0 0 0 rgba(20,184,166,.55)}100%{box-shadow:0 0 0 10px rgba(201,162,39,0)}}
/* Launcher bubble: gentle idle bob, gold ring */
.bpFabWrapper .bpFab{animation:fnd-bot-bob 3.2s ease-in-out infinite;border:2px solid #f59e0b !important}
.bpFabWrapper .bpFab:hover{animation-duration:1.2s}
/* Header + message avatars: subtle idle */
.bpHeaderContentAvatarImage,.bpHeaderContentAvatarFallback,.bpMessageAvatarImage,.bpMessageAvatarFallback{animation:fnd-bot-bob 3.6s ease-in-out infinite;border-radius:9999px}
/* Chat open: avatar looks alive */
body.fnd-bot-open .bpHeaderContentAvatarImage,body.fnd-bot-open .bpHeaderContentAvatarFallback{animation:fnd-bot-talk 1.6s ease-in-out infinite;box-shadow:0 0 0 2px #14b8a6}
/* Bot typing or just replied: talking pulse + expanding gold ring */
body.fnd-bot-typing .bpHeaderContentAvatarImage,body.fnd-bot-typing .bpHeaderContentAvatarFallback,body.fnd-bot-talking .bpHeaderContentAvatarImage,body.fnd-bot-talking .bpHeaderContentAvatarFallback{animation:fnd-bot-talk .55s ease-in-out infinite,fnd-bot-ring 1.1s ease-out infinite}
@media (prefers-reduced-motion: reduce){
.bpFabWrapper .bpFab,.bpHeaderContentAvatarImage,.bpHeaderContentAvatarFallback,.bpMessageAvatarImage,.bpMessageAvatarFallback,body.fnd-bot-open .bpHeaderContentAvatarImage,body.fnd-bot-typing .bpHeaderContentAvatarImage,body.fnd-bot-talking .bpHeaderContentAvatarImage{animation:none !important}
}
`;

type BotpressApi = {
  close?: () => void;
  on?: (event: string, handler: (payload?: unknown) => void) => unknown;
  config?: (cfg: { configuration: Record<string, string> }) => void;
};

// Punch List Pete (Rob, Dec 29, 2026) — name/avatar set from our side
// via Botpress config; dashboard greeting text itself lives in Botpress.
export const PETE_NAME = "Punch List Pete";
export const PETE_AVATAR_URL = "https://fieldndesk.com/pete-avatar.svg";
export const PETE_DESCRIPTION =
  "I'm Punch List Pete with FieldNDesk — ask me about pricing, features, or getting started.";

export function TinkerPublic() {
  const pathname = usePathname();
  const allowed = isTinkerPublicPath(pathname);

  // If the visitor navigates from a public page into the app
  // (sign-in, jobs, money…), tear the widget down so the bubble
  // never follows them onto signed-in screens.
  useEffect(() => {
    if (allowed) return;
    document.body.classList.remove(
      "fnd-bot-open",
      "fnd-bot-typing",
      "fnd-bot-talking",
    );
    try {
      (window as unknown as { botpress?: BotpressApi }).botpress?.close?.();
    } catch {
      /* widget may not be loaded — removal below still runs */
    }
    document
      .querySelectorAll(
        '#bp-web-widget-container, .bp-widget-web, iframe[src*="botpress"], iframe[src*="bpcontent"]',
      )
      .forEach((el) => el.remove());
  }, [allowed]);

  // Wire animation states to Botpress events. Scripts are defer-loaded,
  // so poll briefly for window.botpress.on, then subscribe once.
  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    let talkTimer: ReturnType<typeof setTimeout> | undefined;
    let observer: MutationObserver | undefined;

    const setTyping = () => {
      const typing = document.querySelector(
        '[class*="bpTyping"], [class*="TypingIndicator"], [class*="typing-indicator"]',
      );
      document.body.classList.toggle("fnd-bot-typing", Boolean(typing));
    };

    const wire = (): boolean => {
      const bp = (window as unknown as { botpress?: BotpressApi }).botpress;
      if (!bp?.on) return false;
      try {
        bp.config?.({
          configuration: {
            botName: PETE_NAME,
            botAvatar: PETE_AVATAR_URL,
            fabImage: PETE_AVATAR_URL,
            botDescription: PETE_DESCRIPTION,
          },
        });
      } catch {
        /* dashboard identity still shows if config is refused */
      }
      bp.on("webchat:opened", () =>
        document.body.classList.add("fnd-bot-open"),
      );
      bp.on("webchat:closed", () =>
        document.body.classList.remove(
          "fnd-bot-open",
          "fnd-bot-typing",
          "fnd-bot-talking",
        ),
      );
      bp.on("message", () => {
        // Brief talking pulse when a message lands.
        document.body.classList.add("fnd-bot-talking");
        clearTimeout(talkTimer);
        talkTimer = setTimeout(
          () => document.body.classList.remove("fnd-bot-talking"),
          1400,
        );
      });
      observer = new MutationObserver(setTyping);
      observer.observe(document.body, { childList: true, subtree: true });
      return true;
    };

    if (!wire()) {
      let tries = 0;
      const poll = setInterval(() => {
        if (cancelled || wire() || ++tries > 40) clearInterval(poll);
      }, 500);
      return () => {
        cancelled = true;
        clearInterval(poll);
        clearTimeout(talkTimer);
        observer?.disconnect();
      };
    }
    return () => {
      cancelled = true;
      clearTimeout(talkTimer);
      observer?.disconnect();
    };
  }, [allowed]);

  if (!allowed) return null;
  return (
    <>
      <style>{AVATAR_ANIMATION_CSS}</style>
      <script defer src="https://cdn.botpress.cloud/webchat/v3.6/inject.js" />
      <script
        defer
        src="https://files.bpcontent.cloud/2026/12/28/08/20261228082929-F7XQ8DPP.js"
      />
    </>
  );
}

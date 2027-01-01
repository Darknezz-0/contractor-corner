"use client";

// Launch splash (Rob, Jan 1, 2027): stacked Field / N / Desk,
// each word booms in and stacks, professional, once per session.
// The phone's own install splash shows first (system controlled);
// this plays as the app itself opens. Never blocks for long and
// respects reduced-motion.
import { useEffect, useState } from "react";

const KEY = "fnd-splash-shown";

export function LaunchSplash() {
  const [show, setShow] = useState(false);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    try {
      if (window.sessionStorage.getItem(KEY)) return;
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      window.sessionStorage.setItem(KEY, "1");
    } catch {
      // Storage unavailable: still show once this load.
    }
    setShow(true);
    const t1 = window.setTimeout(() => setLeaving(true), 1900);
    const t2 = window.setTimeout(() => setShow(false), 2300);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, []);

  if (!show) return null;
  return (
    <div
      className={leaving ? "launch-splash launch-splash-leaving" : "launch-splash"}
      aria-hidden="true"
      onClick={() => setShow(false)}
    >
      <div className="launch-stack">
        <span className="launch-word launch-field">Field</span>
        <span className="launch-word launch-n">N</span>
        <span className="launch-word launch-desk">Desk</span>
        <span className="launch-line" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="launch-logo" src="/logo-full.svg" alt="" />
      </div>
    </div>
  );
}

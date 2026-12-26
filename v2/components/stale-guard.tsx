"use client";

// Catches stale-deploy errors that escape component error handling
// (old page, new server). Auto-reloads once; if it happens again
// within a minute, shows a friendly banner instead of looping.
import { useEffect, useState } from "react";
import { isStaleDeployError } from "@/lib/helpers";

export function StaleGuard() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const handle = (msg: string) => {
      if (!isStaleDeployError(msg)) return;
      try {
        const last = Number(sessionStorage.getItem("fnd-stale-reload") || 0);
        if (Date.now() - last > 60_000) {
          sessionStorage.setItem("fnd-stale-reload", String(Date.now()));
          window.location.reload();
          return;
        }
      } catch { /* storage unavailable */ }
      setShow(true);
    };
    const onError = (e: ErrorEvent) => handle(e.message || "");
    const onRejection = (e: PromiseRejectionEvent) =>
      handle(e.reason instanceof Error ? e.reason.message : String(e.reason ?? ""));
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  if (!show) return null;
  return (
    <div role="alert" style={{ position: "fixed", left: "1rem", right: "1rem", bottom: "1rem", zIndex: 9999, background: "var(--surface2)", border: "1px solid var(--accent)", borderRadius: "var(--radius)", padding: "1rem", display: "grid", gap: "0.6rem", maxWidth: "calc(100vw - 2rem)", boxSizing: "border-box" }}>
      <span>The app updated — tap to reload and try again.</span>
      <button type="button" onClick={() => window.location.reload()} style={{ background: "linear-gradient(180deg, #e0ba45, #b8921f)", border: "1px solid var(--accent-deep)", borderRadius: "999px", padding: "0.7rem 1.2rem", minHeight: "52px", color: "#1a1405", fontWeight: 700, cursor: "pointer" }}>
        Reload
      </button>
    </div>
  );
}

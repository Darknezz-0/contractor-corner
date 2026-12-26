// Client-side helpers shared by every tab. Ported from the v2 client
// (App.tsx) — same money formatting, same photo resize, same scroll
// behaviour — minus anything server-side.
import type { JobStatus } from "@/lib/types";

export const STATUS_LABEL: Record<JobStatus, string> = {
  lead: "Lead",
  quoted: "Quoted",
  scheduled: "Scheduled",
  in_progress: "In progress",
  done: "Done",
  invoiced: "Invoiced",
  paid: "Paid",
  cancelled: "Cancelled",
};

// Status dots: slate for early states, safety orange for active work,
// green for done/paid, amber for invoiced, gray for cancelled.
export const STATUS_DOT: Record<JobStatus, string> = {
  lead: "#a99e83",
  quoted: "#b8ad94",
  scheduled: "#c9a227",
  in_progress: "#e6c34d",
  done: "#4cc38a",
  invoiced: "#f5c04e",
  paid: "#2fbf8f",
  cancelled: "#8a8069",
};

export function money(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function parseDollars(s: string): number | null {
  const n = Number(s.replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

export function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate(),
  ).padStart(2, "0")}`;
}

export const APP_UPDATED_MSG = "The app updated — tap to reload and try again.";

export function isStaleDeployError(msg: string): boolean {
  return /Server Action .* was not found|Failed to find Server Action|server action.*not found|ChunkLoadError|Loading chunk .* failed|Failed to load resource.*_next/i.test(msg);
}

export function errText(e: unknown): string {
  const msg = e instanceof Error ? e.message : "";
  // Stale page after a deploy: the server action id no longer exists.
  if (isStaleDeployError(msg)) return APP_UPDATED_MSG;
  // Next.js redacts thrown server-action errors in production into raw
  // digest text — never show that (or other framework noise) to users.
  if (
    !msg ||
    /Server Components render|digest property|omitted in production|Application error|Failed to fetch|NEXT_REDIRECT|nextjs\.org|digest:/i.test(msg)
  ) {
    return "Something went wrong. Please try again.";
  }
  return msg;
}

export function downloadTextFile(filename: string, text: string) {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function newClientId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Resize a photo to max edge 1400px, JPEG 0.82, before upload. */
export async function fileToResizedBase64(
  file: File,
): Promise<{ dataBase64: string; mimeType: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("That photo couldn't be read."));
      el.src = url;
    });
    const maxEdge = 1400;
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const cx = canvas.getContext("2d");
    if (!cx) throw new Error("Photo processing isn't available on this device.");
    cx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
    const base64 = dataUrl.split(",")[1] ?? "";
    return { dataBase64: base64, mimeType: "image/jpeg" };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Reset the page scroll to the very top. Also resets the document
// scrollers and walks up from the app root resetting every ancestor
// that can scroll, so whichever container actually scrolls is covered.
export function scrollPageToTop(from?: HTMLElement | null) {
  try {
    window.scrollTo(0, 0);
    if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
    document.documentElement.scrollTop = 0;
    if (document.body) document.body.scrollTop = 0;
    let el: HTMLElement | null = from ?? document.getElementById("cc-app-root");
    while (el) {
      el.scrollTop = 0;
      el = el.parentElement;
    }
  } catch {
    // Scrolling is best-effort; a failure here must never break navigation.
  }
}

/** Sanitize an error string already in hand (e.g. from a server result). */
export function friendlyErrString(msg: string): string {
  if (isStaleDeployError(msg)) return APP_UPDATED_MSG;
  if (/Server Components render|digest property|omitted in production|Application error|nextjs\.org|digest:/i.test(msg)) {
    return "Something went wrong. Please try again.";
  }
  return msg;
}

"use client";

// Small matching heading icon (Rob, Dec 28, 2026) replacing the
// slanted gold line. One size everywhere, stroke inherits the
// theme gold so it reads in dark and light alike.
import type { ReactNode } from "react";
import { headingIconForTitle, type HeadingIconName } from "@/lib/heading-icons";

const PATHS: Record<HeadingIconName, ReactNode> = {
  briefcase: (<><rect x="3" y="8" width="18" height="12" rx="2" /><path d="M9 8V6a3 3 0 0 1 3-3v0a3 3 0 0 1 3 3v2M3 13h18" /></>),
  users: (<><circle cx="9" cy="8" r="3.5" /><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M16 5.5a3.5 3.5 0 0 1 0 6.4M18.5 14.9c1.6.8 2.5 2.4 2.5 5.1" /></>),
  calculator: (<><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M8.5 7h7M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 15.5h.01M12 15.5h.01M15.5 15.5h.01" /></>),
  money: (<><rect x="3" y="6" width="18" height="12" rx="2" /><circle cx="12" cy="12" r="3" /><path d="M6.5 9.5h.01M17.5 14.5h.01" /></>),
  tag: (<><path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9-9-9Z" /><circle cx="8" cy="8" r="1.6" /></>),
  gear: (<><circle cx="12" cy="12" r="3.2" /><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1" /></>),
  help: (<><circle cx="12" cy="12" r="9" /><path d="M9.5 9.3A2.6 2.6 0 1 1 12 12.4V14M12 17.2h.01" /></>),
  shield: (<><path d="M12 3l7 2.5V11c0 4.8-3 8.2-7 10-4-1.8-7-5.2-7-10V5.5L12 3Z" /><path d="M9 11.5l2 2 4-4" /></>),
  trash: (<><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" /></>),
  camera: (<><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M8.5 7L10 4h4l1.5 3" /><circle cx="12" cy="13.5" r="3.5" /></>),
  note: (<><path d="M6 3h9l4 4v14H6V3Z" /><path d="M15 3v4h4M9 12h6M9 16h6" /></>),
  receipt: (<><path d="M6 3h12v18l-2-1.5L14 21l-2-1.5L10 21l-2-1.5L6 21V3Z" /><path d="M9 8h6M9 12h6" /></>),
  calendar: (<><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>),
  clock: (<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.5 2" /></>),
  wrench: (<><path d="M14.5 6.5a4.5 4.5 0 0 1 5.6-4.4l-3 3 1.4 2.8 3.2-.7a4.5 4.5 0 0 1-6 4.3L7 20.2a2.1 2.1 0 0 1-3-3l8.7-8.7a4.5 4.5 0 0 1 1.8-2Z" /></>),
  list: (<><path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" /></>),
  download: (<><path d="M12 4v11M7 11l5 5 5-5M4 20h16" /></>),
  logout: (<><path d="M14 4h5v16h-5M3 12h11M10 8l4 4-4 4" /></>),
  key: (<><circle cx="8" cy="14" r="4.5" /><path d="M11.5 10.5L20 2M16.5 5.5l3 3M13.8 8.2l2.2 2.2" /></>),
  bell: (<><path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 3h-15L6 16ZM10 21a2.2 2.2 0 0 0 4 0" /></>),
  sync: (<><path d="M20 12a8 8 0 1 1-2.3-5.6M20 3v4h-4" /></>),
  check: (<><circle cx="12" cy="12" r="9" /><path d="M8.5 12.5l2.5 2.5 4.5-5.5" /></>),
  send: (<><path d="M21 3L10.5 13.5M21 3l-6.8 18-3.7-7.5L3 9.8 21 3Z" /></>),
  eye: (<><path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7Z" /><circle cx="12" cy="12" r="3" /></>),
  file: (<><path d="M6 3h9l4 4v14H6V3Z" /><path d="M15 3v4h4" /></>),
};

export function HeadingIcon({ title, icon }: { title?: string; icon?: HeadingIconName }) {
  const name = icon ?? headingIconForTitle(title ?? "");
  return (
    <svg
      className="heading-icon"
      data-heading-icon={name}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}

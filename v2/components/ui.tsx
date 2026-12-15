// Small UI atoms shared by every tab. Ported from the v2 client
// (App.tsx) with the same copy, same black/silver/red palette, and
// plain CSS classes (this app has no Tailwind) instead of utilities.
"use client";

import type { CSSProperties, ReactNode } from "react";
import { STATUS_DOT, STATUS_LABEL } from "@/lib/helpers";
import type { JobStatus } from "@/lib/types";

// Brand: the official FND logo — silver F and D, red N, roofline
// over the top, on black. logo-mark is the FND-and-roofline crop for
// tight spaces (header); logo-full is the complete lockup with the
// name and tagline. Both SVGs wrap an optimized WebP (data URI) so
// they can ship through the text-only push route.
export function CCMark({ size = 40 }: { size?: number }) {
  return (
    <img
      src="/logo-mark.svg"
      alt="Field-N-Desk FND logo mark"
      className="logo-mark"
      style={{ height: size }}
      onError={(e) => { e.currentTarget.style.display = "none"; }}
    />
  );
}

export function LogoFull({ className = "" }: { className?: string }) {
  return (
    <img
      src="/logo-full.svg"
      alt="Field-N-Desk — Plan, Estimate, Invoice, Grow"
      className={`logo-full ${className}`}
      onError={(e) => { e.currentTarget.style.display = "none"; }}
    />
  );
}

export function Section({
  title,
  children,
  right,
  id,
}: {
  title: string;
  children: ReactNode;
  right?: ReactNode;
  id?: string;
}) {
  return (
    <section className="section" id={id}>
      <div className="section-head">
        <h3 className="section-title">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}

export function Card({ children, className = "", style }: { children: ReactNode; className?: string; style?: React.CSSProperties }) {
  return (
    <div className={`card ${className}`} style={style}>
      {children}
    </div>
  );
}

export function ErrBox({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="err-box">
      {error}
    </p>
  );
}

export function PrimaryBtn({
  children,
  onClick,
  disabled,
  ariaLabel,
  submit,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  ariaLabel?: string;
  submit?: boolean;
}) {
  return (
    <button
      type={submit ? "submit" : "button"}
      aria-label={ariaLabel}
      onClick={onClick}
      disabled={disabled}
      className="btn-accent btn-metal-accent"
    >
      {children}
    </button>
  );
}

export function GhostBtn({
  children,
  onClick,
  disabled,
  ariaLabel,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={onClick}
      disabled={disabled}
      className="btn-ghost"
    >
      {children}
    </button>
  );
}

// Secondary action used only inside the Getting Started checklist. It
// must read clearly as a tappable button, but stay visually quieter
// than the solid red PrimaryBtn (the main "+ New job" action).
export function ChecklistBtn({
  children,
  onClick,
  ariaLabel,
}: {
  children: ReactNode;
  onClick?: () => void;
  ariaLabel?: string;
}) {
  return (
    <button type="button" aria-label={ariaLabel} onClick={onClick} className="btn-checklist">
      {children}
      <span aria-hidden className="muted">
        {" ›"}
      </span>
    </button>
  );
}

export function StatusChip({ status }: { status: JobStatus }) {
  return (
    <span className="chip">
      <span aria-hidden className="dot" style={{ background: STATUS_DOT[status] }} />
      {STATUS_LABEL[status]}
    </span>
  );
}

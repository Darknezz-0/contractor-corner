"use client";

// Light/dark toggle (Rob, Dec 28, 2026). Black/gold dark is the
// default; light is for people who have a hard time seeing dark.
// Choice persists on the device. Header variant sits beside the
// menu in the app shell; floating variant covers sign-in, public
// and onboarding screens so the toggle is reachable everywhere.
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import {
  nextTheme,
  resolveTheme,
  themeToggleLabel,
  THEME_COLORS,
  THEME_STORAGE_KEY,
  type Theme,
} from "@/lib/theme";

function currentTheme(): Theme {
  if (typeof document === "undefined") return "dark";
  return resolveTheme(document.documentElement.dataset.theme);
}

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", THEME_COLORS[theme]);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Storage unavailable: choice still holds for this visit.
  }
}

export function ThemeToggle({ floating = false }: { floating?: boolean }) {
  const pathname = usePathname();
  const [theme, setTheme] = useState<Theme>("dark");
  useEffect(() => {
    setTheme(currentTheme());
    const onStorage = (e: StorageEvent) => {
      if (e.key === THEME_STORAGE_KEY) setTheme(resolveTheme(e.newValue));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  // The app shell renders its own header toggle; the floating one
  // only shows on screens without the shell.
  const inAppShell =
    pathname.startsWith("/jobs") ||
    pathname.startsWith("/estimates") ||
    pathname.startsWith("/customers") ||
    pathname.startsWith("/money") ||
    pathname.startsWith("/prices") ||
    pathname.startsWith("/setup") ||
    pathname.startsWith("/admin");
  if (floating && inAppShell) return null;
  const label = themeToggleLabel(theme);
  return (
    <button
      type="button"
      className={floating ? "theme-toggle theme-toggle-floating" : "theme-toggle"}
      aria-label={label}
      aria-pressed={theme === "light"}
      title={label}
      onClick={() => {
        const next = nextTheme(theme);
        applyTheme(next);
        setTheme(next);
      }}
    >
      <span aria-hidden="true">{theme === "dark" ? "☀" : "☾"}</span>
      <span className="theme-toggle-text">{theme === "dark" ? "Light" : "Dark"}</span>
    </button>
  );
}

// Theme choice (Rob, Dec 28, 2026): the black/gold look IS dark
// mode and stays the default for everyone. Light mode is an opt-in
// for people who have a hard time seeing dark screens. The choice
// is remembered on the device; no choice saved = dark, always —
// the phone's system setting never overrides the brand default.
export type Theme = "dark" | "light";

export const THEME_STORAGE_KEY = "fieldndesk-theme";
export const DEFAULT_THEME: Theme = "dark";

export function resolveTheme(stored: string | null | undefined): Theme {
  return stored === "light" ? "light" : DEFAULT_THEME;
}

export function nextTheme(current: Theme): Theme {
  return current === "dark" ? "light" : "dark";
}

export function themeToggleLabel(current: Theme): string {
  return current === "dark" ? "Switch to light mode" : "Switch to dark mode";
}

export const THEME_COLORS: Record<Theme, string> = {
  dark: "#050505",
  light: "#f7f3e8",
};

// Runs before first paint (injected in the root layout) so a saved
// light choice never flashes black first. Default stays dark.
export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("${THEME_STORAGE_KEY}");var theme=t==="light"?"light":"dark";document.documentElement.dataset.theme=theme;var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",theme==="light"?"${THEME_COLORS.light}":"${THEME_COLORS.dark}");}catch(e){document.documentElement.dataset.theme="dark";}})();`;

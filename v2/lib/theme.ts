// Theme choice (Rob, Dec 29, 2026): LIGHT is the default for new
// visitors (familiar scanning, glare); black/gold dark is the toggle
// preference. A saved explicit choice always wins — users who chose
// dark or light keep it. No saved choice = light.
export type Theme = "dark" | "light";

export const THEME_STORAGE_KEY = "fieldndesk-theme";
export const DEFAULT_THEME: Theme = "light";

export function resolveTheme(stored: string | null | undefined): Theme {
  return stored === "dark" || stored === "light" ? stored : DEFAULT_THEME;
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
// dark choice never flashes light first. Default is light.
export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("${THEME_STORAGE_KEY}");var theme=t==="dark"?"dark":"light";document.documentElement.dataset.theme=theme;var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",theme==="light"?"${THEME_COLORS.light}":"${THEME_COLORS.dark}");}catch(e){document.documentElement.dataset.theme="light";}})();`;

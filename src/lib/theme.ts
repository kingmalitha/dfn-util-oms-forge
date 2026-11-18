import { useEffect, useState } from "react";

/**
 * Colour theme. Stored in localStorage (not settings.json) so index.html can apply it before first paint,
 * and every window of the app (main, notify popup) shares it.
 */
export type Theme = "dark" | "light" | "system";
export const THEMES: Theme[] = ["dark", "light", "system"];
const KEY = "oms-forge-theme";
const EVENT = "oms-forge-theme";

export function getTheme(): Theme {
  const v = localStorage.getItem(KEY);
  return v === "light" || v === "system" ? v : "dark";
}

export function resolveTheme(t: Theme = getTheme()): "dark" | "light" {
  if (t !== "system") return t;
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

/** Window background for new native windows, matching --background. */
export function themeBackground(): string {
  return resolveTheme() === "light" ? "#ffffff" : "#0a0a0a";
}

export function applyTheme(t: Theme = getTheme()): void {
  const dark = resolveTheme(t) === "dark";
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.style.background = "";
  document.body.style.background = "";
}

export function setTheme(t: Theme): void {
  localStorage.setItem(KEY, t);
  applyTheme(t);
  window.dispatchEvent(new Event(EVENT));
}

/** Current theme setting; re-applies on OS changes (system), other windows (storage) and setTheme. */
export function useTheme(): Theme {
  const [theme, set] = useState(getTheme);
  useEffect(() => {
    const sync = () => {
      const t = getTheme();
      set(t);
      applyTheme(t);
    };
    sync();
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    mq.addEventListener("change", sync);
    window.addEventListener("storage", sync);
    window.addEventListener(EVENT, sync);
    return () => {
      mq.removeEventListener("change", sync);
      window.removeEventListener("storage", sync);
      window.removeEventListener(EVENT, sync);
    };
  }, []);
  return theme;
}

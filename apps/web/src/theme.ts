// Light or dark. The app follows the device unless the reader chose one here,
// and the choice is kept in this browser, not in the account: a phone and a
// desk can differ.
import { useSyncExternalStore } from "react";

export type Theme = "auto" | "light" | "dark";

export const THEME_LABELS: Record<Theme, string> = {
  auto: "Match this device",
  light: "Light",
  dark: "Dark, the late edition",
};

/** `index.html` reads the same key before the app loads, so the page never flashes the other one. */
const KEY = "tmmaculate:theme";

const listeners = new Set<() => void>();

function stored(): Theme {
  try {
    const value = window.localStorage.getItem(KEY);
    return value === "light" || value === "dark" ? value : "auto";
  } catch {
    // Storage can be turned off; the device's setting is used then.
    return "auto";
  }
}

/** The paper, as `styles.css` has it: the color the browser's own bars take. */
const PAPER = { light: "#f2f2ef", dark: "#151513" };

/**
 * Puts the choice on the page: the stylesheet's colors follow `data-theme`,
 * and the browser's bars the two `theme-color` tags of `index.html`, one for
 * a light device and one for a dark one.
 */
function apply(theme: Theme) {
  if (theme === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  for (const bar of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    bar.content = PAPER[theme === "auto" ? (bar.media.includes("dark") ? "dark" : "light") : theme];
  }
}

export function setTheme(theme: Theme) {
  try {
    if (theme === "auto") window.localStorage.removeItem(KEY);
    else window.localStorage.setItem(KEY, theme);
  } catch {
    // Kept for this visit only.
  }
  apply(theme);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab of the app changed it.
  const onStorage = (event: StorageEvent) => {
    if (event.key !== KEY) return;
    apply(stored());
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** What the page is showing now: the stored choice, or one made this visit that could not be stored. */
const current = (): Theme => {
  const shown = document.documentElement.dataset.theme;
  return shown === "light" || shown === "dark" ? shown : "auto";
};

/** The reader's choice, and the way to change it. */
export function useTheme(): [Theme, (theme: Theme) => void] {
  return [useSyncExternalStore(subscribe, current), setTheme];
}

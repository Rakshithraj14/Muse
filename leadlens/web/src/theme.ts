import { browserStorage } from "./storage";

export type Theme = "dark" | "light" | "system";

// index.html reads the same key before first paint.
const STORAGE_KEY = "leadlens.theme";

/** Dark unless the user chose something else. */
export function getTheme(): Theme {
  const saved = browserStorage.getItem(STORAGE_KEY);
  return saved === "light" || saved === "system" ? saved : "dark";
}

export function setTheme(theme: Theme): void {
  try {
    browserStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // Storage is full or blocked, so the theme only lasts for this visit.
  }
  document.documentElement.dataset.theme = theme;
  syncBrowserColor();
}

/** Matches the browser's own bar to the page background. */
export function syncBrowserColor(): void {
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", getComputedStyle(document.body).backgroundColor);
}

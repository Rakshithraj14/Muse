import { useSyncExternalStore } from "react";
import { browserStorage } from "./storage";

/** Chrome's event for installing a web app; not in the TypeScript DOM types. */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DISMISSED_KEY = "leadlens.install.dismissed";

let offer: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function setOffer(next: InstallPromptEvent | null): void {
  offer = next;
  for (const listener of listeners) listener();
}

/** Call once at startup: the browser sends the event early and only once. */
export function watchInstallOffer(): void {
  window.addEventListener("beforeinstallprompt", (event) => {
    if (browserStorage.getItem(DISMISSED_KEY)) return;
    // Keeps the browser from showing its own banner.
    event.preventDefault();
    setOffer(event as InstallPromptEvent);
  });
  window.addEventListener("appinstalled", () => setOffer(null));
}

/** Whether this browser can install the app and the user has not said no. */
export function useInstallOffer(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => offer !== null,
  );
}

export async function install(): Promise<void> {
  const current = offer;
  if (!current) return;
  // Each event can only be used once.
  setOffer(null);
  const { outcome } = await current.prompt();
  if (outcome === "dismissed") dismissInstall();
}

/** Does not ask again on this device. */
export function dismissInstall(): void {
  setOffer(null);
  try {
    browserStorage.setItem(DISMISSED_KEY, "1");
  } catch {
    // Storage is full or blocked, so the offer may come back on the next visit.
  }
}

import { useSyncExternalStore } from "react";
import { ConsentStore, type ConsentState } from "./core/consent";
import { browserStorage } from "./storage";

export const consentStore = new ConsentStore(browserStorage);

window.addEventListener("storage", () => consentStore.storageChanged());

export function useConsent(): ConsentState {
  return useSyncExternalStore(consentStore.subscribe, consentStore.get);
}

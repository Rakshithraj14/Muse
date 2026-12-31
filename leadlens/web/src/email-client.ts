import { useSyncExternalStore } from "react";
import {
  createEmailClientStore,
  EMAIL_CLIENT_STORAGE_KEY,
  type EmailClient,
} from "./core/email-client";
import { browserStorage } from "./storage";

export const emailClientStore = createEmailClientStore(browserStorage);

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (event) => {
    if (event.key === EMAIL_CLIENT_STORAGE_KEY || event.key === null) {
      emailClientStore.notify();
    }
  });
}

export function getEmailClient(): EmailClient | null {
  return emailClientStore.get();
}

export function setEmailClient(client: EmailClient): boolean {
  return emailClientStore.set(client);
}

export function clearEmailClient(): boolean {
  return emailClientStore.clear();
}

export function useEmailClient(): EmailClient | null {
  return useSyncExternalStore(emailClientStore.subscribe, emailClientStore.get, () => null);
}

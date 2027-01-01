import { useSyncExternalStore } from "react";
import { createMessageTemplateStore } from "./core/message-store";
import { browserStorage } from "./storage";

export const messageStore = createMessageTemplateStore(browserStorage);

export function useMessageTemplates() {
  return useSyncExternalStore(messageStore.subscribe, messageStore.get, messageStore.get);
}

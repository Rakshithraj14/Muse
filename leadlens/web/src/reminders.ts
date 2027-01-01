import type { Reminder } from "@leadlens/shared";
import { useSyncExternalStore } from "react";
import { ReminderStore } from "./core/reminders";
import { browserStorage } from "./storage";

export const reminderStore = new ReminderStore(browserStorage);

window.addEventListener("storage", () => {
  reminderStore.notify();
});

export function useReminders(): Reminder[] {
  return useSyncExternalStore(reminderStore.subscribe, reminderStore.list);
}

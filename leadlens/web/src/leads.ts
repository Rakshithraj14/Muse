import type { Lead } from "@leadlens/shared";
import { useSyncExternalStore } from "react";
import { leadsToCsv } from "./core/csv";
import { LeadStore } from "./core/lead-store";

export const leadStore = new LeadStore(window.localStorage);

// Fires when another tab changes the stored leads.
window.addEventListener("storage", leadStore.notify);

export function useLeads(): Lead[] {
  return useSyncExternalStore(leadStore.subscribe, leadStore.list);
}

export function downloadCsv(leads: readonly Lead[]): void {
  // The byte order mark makes Excel read the file as UTF-8.
  const blob = new Blob(["\uFEFF", leadsToCsv(leads)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `leadlens-leads-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

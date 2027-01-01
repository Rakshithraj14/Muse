import type { Lead, LeadEvent, WorkspaceLead } from "@leadlens/shared";
import { useSyncExternalStore } from "react";
import { eventCsvFileName, eventSlug, leadsForEvent, leadsToCsv, teamLeadsToCsv } from "./core/csv";
import { EventStore } from "./core/events";
import { LeadStore } from "./core/lead-store";
import { toVcard, vcardFileName } from "./core/vcard";
import { download } from "./download";
import { browserStorage } from "./storage";

export const leadStore = new LeadStore(browserStorage);
export const eventStore = new EventStore(browserStorage);

// Fires when another tab changes the stored leads or events.
window.addEventListener("storage", () => {
  leadStore.notify();
  eventStore.notify();
});

export function useLeads(): Lead[] {
  return useSyncExternalStore(leadStore.subscribe, leadStore.list);
}

export function useEvents(): LeadEvent[] {
  return useSyncExternalStore(eventStore.subscribe, eventStore.list);
}

/** Stored data that could not be read, for the user to download or discard. Usually null. */
export function useUnreadable(store: typeof leadStore | typeof eventStore): string | null {
  return useSyncExternalStore(store.subscribe, store.unreadable);
}

export function downloadUnreadable(data: string): void {
  download(new Blob([data], { type: "text/plain;charset=utf-8" }), "leadlens-unreadable-data.txt");
}

/** How a lead is called in the app, whichever details it has. */
export function titleOf(lead: Lead): string {
  return lead.name || lead.company || lead.email || lead.phone || lead.website;
}

export function downloadCsv(leads: readonly Lead[], events: readonly LeadEvent[]): void {
  // The byte order mark makes Excel read the file as UTF-8.
  const blob = new Blob(["\uFEFF", leadsToCsv(leads, events)], { type: "text/csv;charset=utf-8" });
  download(blob, `leadlens-leads-${new Date().toISOString().slice(0, 10)}.csv`);
}

/** Exports only one event's local leads. Returns false instead of downloading an empty file. */
export function downloadEventCsv(
  leads: readonly Lead[],
  events: readonly LeadEvent[],
  eventId: string | null,
  eventName: string,
): boolean {
  const matched = leadsForEvent(leads, events, eventId);
  if (matched.length === 0) return false;
  // The byte order mark makes Excel read the file as UTF-8.
  const blob = new Blob(["\uFEFF", leadsToCsv(matched, events)], { type: "text/csv;charset=utf-8" });
  download(blob, eventCsvFileName(eventId, eventName));
  return true;
}

export function downloadTeamCsv(leads: readonly WorkspaceLead[], teamName: string): void {
  // The byte order mark makes Excel read the file as UTF-8.
  const blob = new Blob(["\uFEFF", teamLeadsToCsv(leads)], { type: "text/csv;charset=utf-8" });
  download(blob, `leadlens-team-${eventSlug(teamName)}-${new Date().toISOString().slice(0, 10)}.csv`);
}

/** Phones offer to add the downloaded file to the contacts. */
export function downloadVcard(lead: Lead): void {
  const blob = new Blob([toVcard(lead)], { type: "text/vcard;charset=utf-8" });
  download(blob, vcardFileName(titleOf(lead)));
}

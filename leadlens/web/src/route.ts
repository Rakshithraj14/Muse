import { useSyncExternalStore } from "react";

export const PAGES = [
  "#/",
  "#/leads",
  "#/reminders",
  "#/import",
  "#/events",
  "#/analytics",
  "#/team",
  "#/join",
  "#/scan",
  "#/settings",
  "#/card",
  "#/plans",
  "#/privacy",
  "#/terms",
] as const;
export type Page = (typeof PAGES)[number];

function subscribe(listener: () => void): () => void {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

/** The page and options in the address, such as "#/leads?event=1". */
export function useRoute(): { page: Page; options: URLSearchParams } {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  const [path = "", query = ""] = hash.split("?");
  return { page: PAGES.find((page) => page === path) ?? "#/", options: new URLSearchParams(query) };
}

export function leadsLink(eventId: string | null): string {
  return eventId ? `#/leads?${new URLSearchParams({ event: eventId })}` : "#/leads";
}

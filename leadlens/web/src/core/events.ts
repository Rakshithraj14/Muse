import type { Lead, LeadEvent } from "@leadlens/shared";
import { createId, LocalList } from "./local-list";

/** Longest poster kept with an event, as a data URL in characters. */
export const MAX_POSTER_LENGTH = 50_000;
/** Posters are only stored while all events together stay below this many characters. */
export const POSTER_BUDGET = 400_000;

export type EventFields = Pick<LeadEvent, "name" | "date" | "location"> & {
  poster?: string | undefined;
};

/** Events live in this browser, like leads. */
export class EventStore extends LocalList<LeadEvent> {
  constructor(storage: Storage) {
    super(storage, {
      key: "leadlens.events.v1",
      recoveryKey: "leadlens.events.unreadable",
      upgrade: (event) => event,
    });
  }

  /** Saves without the poster when there is no room for it. Throws if even that is refused. */
  add(fields: EventFields): LeadEvent {
    const event = { id: createId(), createdAt: new Date().toISOString() };
    return this.#save(event, fields, (next) => [next, ...this.list()]);
  }

  /** Returns null if the event is gone. Throws if the browser refuses the write. */
  update(id: string, fields: EventFields): LeadEvent | null {
    const event = this.list().find((item) => item.id === id);
    if (!event) return null;
    return this.#save(event, fields, (next) =>
      this.list().map((item) => (item.id === id ? next : item)),
    );
  }

  #save(
    { id, createdAt }: Pick<LeadEvent, "id" | "createdAt">,
    { name, date, location, poster }: EventFields,
    place: (event: LeadEvent) => LeadEvent[],
  ): LeadEvent {
    const event: LeadEvent = { id, createdAt, name: name.trim(), date, location: location.trim() };
    const kept = this.writeWithPhoto(
      (photo) => place(photo ? { ...event, poster: photo } : event),
      poster,
      POSTER_BUDGET,
    );
    return kept && poster ? { ...event, poster } : event;
  }
}

/** What is wrong with the event, by field. Empty when it can be saved. */
export function checkEvent({ name, date }: EventFields): { name?: string; date?: string } {
  return {
    ...(!name.trim() && { name: "Give the event a name." }),
    // Date inputs give "" for a date that is incomplete or does not exist.
    ...(!/^\d{4}-\d{2}-\d{2}$/.test(date) && { date: "Pick the day of the event." }),
  };
}

/** The user's own calendar day, e.g. "2026-12-31". */
export function dayOf(time: Date): string {
  const part = (value: number) => String(value).padStart(2, "0");
  return `${time.getFullYear()}-${part(time.getMonth() + 1)}-${part(time.getDate())}`;
}

/** Latest day first. */
export function sortEvents(events: readonly LeadEvent[]): LeadEvent[] {
  return [...events].sort((a, b) => b.date.localeCompare(a.date));
}

const RECENT_MS = 24 * 60 * 60 * 1000;

/**
 * The event a new lead most likely belongs to: the one of the lead saved in the last day,
 * so a second day at the same fair carries on, else one that is today.
 */
export function likelyEventId(
  events: readonly LeadEvent[],
  leads: readonly Lead[],
  now: Date,
): string | null {
  const last = leads[0];
  if (last && now.getTime() - Date.parse(last.createdAt) < RECENT_MS) {
    const event = events.find(({ id }) => id === last.eventId);
    if (event) return event.id;
  }
  return events.find(({ date }) => date === dayOf(now))?.id ?? null;
}

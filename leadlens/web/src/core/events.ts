import type { EventAiSummary, Lead, LeadEvent } from "@leadlens/shared";
import { createId, LocalList } from "./local-list";

/** Longest poster kept with an event, as a data URL in characters. */
export const MAX_POSTER_LENGTH = 50_000;
/** Posters are only stored while all events together stay below this many characters. */
export const POSTER_BUDGET = 400_000;

export type EventFields = Pick<LeadEvent, "name" | "date" | "location"> & {
  poster?: string | undefined;
  aiSummary?: EventAiSummary | null | undefined;
};

/** Events live in this browser, like leads. */
export class EventStore extends LocalList<LeadEvent> {
  constructor(storage: Storage) {
    super(storage, {
      key: "leadlens.events.v1",
      recoveryKey: "leadlens.events.unreadable",
      // Events saved before edits were timed have not changed since, as far as anyone knows.
      upgrade: (event) => ({
        ...event,
        updatedAt: event.updatedAt ?? event.createdAt,
        aiSummary: event.aiSummary ?? null,
      }),
    });
  }

  /** Saves without the poster when there is no room for it. Throws if even that is refused. */
  add(fields: EventFields): LeadEvent {
    const now = new Date().toISOString();
    const event = { id: createId(), createdAt: now, updatedAt: now };
    return this.#save(event, fields, (next) => [next, ...this.list()]);
  }

  /** Returns null if the event is gone. Throws if the browser refuses the write. */
  update(id: string, fields: EventFields): LeadEvent | null {
    const event = this.list().find((item) => item.id === id);
    if (!event) return null;
    const nextSummary = fields.aiSummary === undefined ? event.aiSummary ?? null : fields.aiSummary;
    const changed =
      fields.name.trim() !== event.name ||
      fields.date !== event.date ||
      fields.location.trim() !== event.location ||
      fields.poster !== event.poster ||
      JSON.stringify(nextSummary) !== JSON.stringify(event.aiSummary ?? null);
    const updatedAt = changed ? new Date().toISOString() : event.updatedAt;
    return this.#save({ ...event, updatedAt }, { ...fields, aiSummary: nextSummary }, (next) =>
      this.list().map((item) => (item.id === id ? next : item)),
    );
  }

  /** Saves an AI-generated post-event summary without touching the poster or metadata. */
  setSummary(id: string, summary: EventAiSummary | null): LeadEvent | null {
    const event = this.list().find((item) => item.id === id);
    if (!event) return null;
    const updated: LeadEvent = {
      ...event,
      aiSummary: summary,
      updatedAt: new Date().toISOString(),
    };
    this.write(this.list().map((item) => (item.id === id ? updated : item)));
    return updated;
  }

  #save(
    { id, createdAt, updatedAt }: Pick<LeadEvent, "id" | "createdAt" | "updatedAt">,
    { name, date, location, poster, aiSummary }: EventFields,
    place: (event: LeadEvent) => LeadEvent[],
  ): LeadEvent {
    const event: LeadEvent = {
      id,
      createdAt,
      updatedAt,
      name: name.trim(),
      date,
      location: location.trim(),
      aiSummary: aiSummary ?? null,
    };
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
 * The event a new lead most likely belongs to: one that is today, since cards scanned that day
 * are promised to it. Without one, a second day at the same fair carries on with the event of
 * the last lead. An older event also carries on if the user chose it over today's one.
 */
export function likelyEventId(
  events: readonly LeadEvent[],
  leads: readonly Lead[],
  now: Date,
): string | null {
  const last = leads[0];
  const isRecent = last && now.getTime() - Date.parse(last.createdAt) < RECENT_MS;
  const carriedOn = isRecent ? events.find(({ id }) => id === last.eventId) : undefined;
  const day = dayOf(now);
  const today = events.find(({ date }) => date === day);
  if (!last || !carriedOn || carriedOn.date === day) return (carriedOn ?? today)?.id ?? null;
  const chosenOverToday =
    today && dayOf(new Date(last.createdAt)) === day && last.createdAt > today.createdAt;
  return today && !chosenOverToday ? today.id : carriedOn.id;
}

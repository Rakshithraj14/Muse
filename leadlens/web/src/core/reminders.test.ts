import type { Lead } from "@leadlens/shared";
import { describe, expect, it } from "vitest";
import { EMPTY_FIELDS } from "./lead-fields";
import { memoryStorage } from "./memory-storage";
import {
  addDays,
  buildReminderLists,
  dueBucket,
  formatDueLabel,
  isValidDateString,
  ReminderStore,
} from "./reminders";

function makeLead(id: string, name: string, followUpDate: string | null = null): Lead {
  return {
    ...EMPTY_FIELDS,
    id,
    name,
    followUpDate,
    createdAt: "2027-01-01T09:00:00.000Z",
    updatedAt: "2027-01-01T09:00:00.000Z",
    workspaceId: null,
    scannedBy: null,
  };
}

describe("reminder date helpers", () => {
  it("validates real calendar dates and rejects impossible ones", () => {
    expect(isValidDateString("2027-01-05")).toBe(true);
    expect(isValidDateString("2028-02-29")).toBe(true);
    expect(isValidDateString("2027-02-29")).toBe(false);
    expect(isValidDateString("2027-02-30")).toBe(false);
    expect(isValidDateString("2027-13-01")).toBe(false);
    expect(isValidDateString("05/01/2027")).toBe(false);
    expect(isValidDateString(null)).toBe(false);
  });

  it("adds days across month and year boundaries", () => {
    expect(addDays("2027-01-31", 1)).toBe("2027-02-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("buckets and formats due labels relative to today", () => {
    expect(dueBucket("2027-01-01", "2027-01-03")).toBe("overdue");
    expect(dueBucket("2027-01-03", "2027-01-03")).toBe("today");
    expect(dueBucket("2027-01-04", "2027-01-03")).toBe("upcoming");
    expect(formatDueLabel("2027-01-01", "09:30", "2027-01-03")).toBe("Overdue 2 days · 09:30");
    expect(formatDueLabel("2027-01-02", null, "2027-01-03")).toBe("Overdue 1 day");
    expect(formatDueLabel("2027-01-03", "14:00", "2027-01-03")).toBe("Today · 14:00");
    expect(formatDueLabel("2027-01-04", null, "2027-01-03")).toBe("Tomorrow");
  });
});

describe("ReminderStore & lists", () => {
  it("adds, completes, reopens, snoozes, clears completed, and validates inputs", () => {
    const store = new ReminderStore(memoryStorage());
    expect(() => store.add({ title: "  ", dueDate: "2027-01-05" })).toThrow();
    expect(() => store.add({ title: "Bad date", dueDate: "2027-02-30" })).toThrow();
    expect(() => store.add({ title: "Bad time", dueDate: "2027-01-05", dueTime: "24:00" })).toThrow();

    const first = store.add({
      title: "  Send proposal  ",
      note: "  Include pricing ",
      dueDate: "2027-01-02",
      dueTime: "10:00",
    });
    expect(first.title).toBe("Send proposal");
    expect(first.note).toBe("Include pricing");
    expect(first.completedAt).toBeNull();

    // Snoozing an overdue item moves it relative to today, not stuck in the past.
    store.snooze(first.id, 1);
    expect(store.list()[0]!.dueDate > "2027-01-01").toBe(true);

    // Complete is idempotent; reopen clears completedAt.
    store.complete(first.id);
    const doneAt = store.list()[0]!.completedAt;
    expect(doneAt).not.toBeNull();
    store.complete(first.id);
    expect(store.list()[0]!.completedAt).toBe(doneAt);
    store.reopen(first.id);
    expect(store.list()[0]!.completedAt).toBeNull();

    store.complete(first.id);
    const open = store.add({ title: "Keep me", dueDate: "2027-01-10" });
    store.clearCompleted();
    expect(store.list().map((r) => r.id)).toEqual([open.id]);
  });

  it("partitions overdue, today, upcoming, and completed across custom reminders and lead follow-ups", () => {
    const store = new ReminderStore(memoryStorage());
    const overdueRem = store.add({ title: "Old call", dueDate: "2027-01-01", dueTime: "15:00" });
    const todayTimed = store.add({ title: "Noon check-in", dueDate: "2027-01-03", dueTime: "12:00" });
    const todayAllDay = store.add({ title: "Send brochure", dueDate: "2027-01-03" });
    const upcomingRem = store.add({ title: "Book demo", dueDate: "2027-01-06" });
    const doneRem = store.recordCompleted({ title: "Sent intro", dueDate: "2027-01-02" });

    const leads = [
      makeLead("lead-1", "Asha Rao", "2027-01-02"), // overdue
      makeLead("lead-2", "Vikram Shah", "2027-01-03"), // today
      makeLead("lead-3", "Meera Nair", "2027-01-08"), // upcoming
      makeLead("lead-4", "No date", null),
    ];

    const lists = buildReminderLists(store.list(), leads, "2027-01-03");
    expect(lists.counts).toEqual({ overdue: 2, today: 3, upcoming: 2, completed: 1, openTotal: 7 });
    // Overdue sorted oldest first.
    expect(lists.overdue.map((item) => item.key)).toEqual([
      `reminder:${overdueRem.id}`,
      "lead:lead-1",
    ]);
    // Today sorted timed first, then all-day.
    expect(lists.today.map((item) => item.key)).toEqual([
      `reminder:${todayTimed.id}`,
      "lead:lead-2",
      `reminder:${todayAllDay.id}`,
    ]);
    expect(lists.upcoming.map((item) => item.key)).toEqual([
      `reminder:${upcomingRem.id}`,
      "lead:lead-3",
    ]);
    expect(lists.completed.map((r) => r.id)).toEqual([doneRem.id]);
  });

  it("recovers unreadable storage and keeps existing items when write fails", () => {
    const storage = memoryStorage();
    storage.setItem("leadlens.reminders.v1", "{not json");
    const store = new ReminderStore(storage);
    expect(store.list()).toEqual([]);
    const saved = store.add({ title: "Fresh", dueDate: "2027-01-05" });
    expect(storage.getItem("leadlens.reminders.unreadable")).toBe("{not json");

    storage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    expect(() => store.add({ title: "Will fail", dueDate: "2027-01-06" })).toThrow();
    expect(store.list()).toEqual([saved]);
  });
});

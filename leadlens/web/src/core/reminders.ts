import type { Lead, Reminder } from "@leadlens/shared";
import { dayOf } from "./events";
import { createId, LocalList } from "./local-list";

export type DueBucket = "overdue" | "today" | "upcoming";

export interface NewReminder {
  leadId?: string | null;
  title: string;
  note?: string;
  dueDate: string;
  dueTime?: string | null;
}

export type ReminderListItem =
  | {
      kind: "reminder";
      key: string;
      reminder: Reminder;
      lead: Lead | null;
      dueDate: string;
      dueTime: string | null;
      bucket: DueBucket;
    }
  | {
      kind: "lead-follow-up";
      key: string;
      lead: Lead;
      dueDate: string;
      dueTime: null;
      bucket: DueBucket;
    };

export interface ReminderLists {
  overdue: ReminderListItem[];
  today: ReminderListItem[];
  upcoming: ReminderListItem[];
  completed: Reminder[];
  counts: {
    overdue: number;
    today: number;
    upcoming: number;
    completed: number;
    openTotal: number;
  };
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** True only for a real calendar day formatted as YYYY-MM-DD. */
export function isValidDateString(value: string | null | undefined): value is string {
  if (typeof value !== "string") return false;
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const parsed = new Date(year, month - 1, day);
  return (
    parsed.getFullYear() === year &&
    parsed.getMonth() === month - 1 &&
    parsed.getDate() === day
  );
}

export function isValidTimeString(value: string | null | undefined): value is string {
  return typeof value === "string" && TIME_RE.test(value);
}

export function todayDay(now = new Date()): string {
  return dayOf(now);
}

/** Adds whole calendar days to a YYYY-MM-DD string in local time. */
export function addDays(dateStr: string, days: number): string {
  if (!isValidDateString(dateStr)) return dayOf(new Date());
  const [y, m, d] = dateStr.split("-").map(Number);
  return dayOf(new Date(y!, m! - 1, d! + days));
}

function dayDiff(fromDate: string, toDate: string): number {
  const [fy, fm, fd] = fromDate.split("-").map(Number);
  const [ty, tm, td] = toDate.split("-").map(Number);
  const a = Date.UTC(fy!, fm! - 1, fd!);
  const b = Date.UTC(ty!, tm! - 1, td!);
  return Math.round((b - a) / 86_400_000);
}

export function dueBucket(dueDate: string, today = todayDay()): DueBucket {
  if (dueDate < today) return "overdue";
  if (dueDate === today) return "today";
  return "upcoming";
}

const shortDateFmt = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
});

export function formatDueDate(dueDate: string): string {
  if (!isValidDateString(dueDate)) return dueDate;
  return shortDateFmt.format(new Date(`${dueDate}T00:00`));
}

export function formatDueLabel(
  dueDate: string,
  dueTime: string | null | undefined,
  today = todayDay(),
): string {
  const suffix = dueTime ? ` · ${dueTime}` : "";
  if (!isValidDateString(dueDate)) return `${dueDate}${suffix}`;
  const diff = dayDiff(today, dueDate);
  if (diff < -1) return `Overdue ${Math.abs(diff)} days${suffix}`;
  if (diff === -1) return `Overdue 1 day${suffix}`;
  if (diff === 0) return `Today${suffix}`;
  if (diff === 1) return `Tomorrow${suffix}`;
  return `${formatDueDate(dueDate)}${suffix}`;
}

export function leadFollowUpBucket(lead: Lead, today = todayDay()): DueBucket | null {
  if (!isValidDateString(lead.followUpDate)) return null;
  return dueBucket(lead.followUpDate, today);
}

function compareOpenItems(a: ReminderListItem, b: ReminderListItem): number {
  const byDate = a.dueDate.localeCompare(b.dueDate);
  if (byDate !== 0) return byDate;
  const aTime = a.dueTime ?? "99:99";
  const bTime = b.dueTime ?? "99:99";
  const byTime = aTime.localeCompare(bTime);
  if (byTime !== 0) return byTime;
  return a.key.localeCompare(b.key);
}

export function buildReminderLists(
  reminders: readonly Reminder[],
  leads: readonly Lead[],
  today = todayDay(),
): ReminderLists {
  const leadById = new Map(leads.map((lead) => [lead.id, lead]));
  const overdue: ReminderListItem[] = [];
  const dueToday: ReminderListItem[] = [];
  const upcoming: ReminderListItem[] = [];
  const completed: Reminder[] = [];

  const place = (item: ReminderListItem) => {
    if (item.bucket === "overdue") overdue.push(item);
    else if (item.bucket === "today") dueToday.push(item);
    else upcoming.push(item);
  };

  for (const reminder of reminders) {
    if (reminder.completedAt) {
      completed.push(reminder);
      continue;
    }
    if (!isValidDateString(reminder.dueDate)) continue;
    place({
      kind: "reminder",
      key: `reminder:${reminder.id}`,
      reminder,
      lead: reminder.leadId ? (leadById.get(reminder.leadId) ?? null) : null,
      dueDate: reminder.dueDate,
      dueTime: isValidTimeString(reminder.dueTime) ? reminder.dueTime : null,
      bucket: dueBucket(reminder.dueDate, today),
    });
  }

  for (const lead of leads) {
    if (!isValidDateString(lead.followUpDate)) continue;
    place({
      kind: "lead-follow-up",
      key: `lead:${lead.id}`,
      lead,
      dueDate: lead.followUpDate,
      dueTime: null,
      bucket: dueBucket(lead.followUpDate, today),
    });
  }

  overdue.sort(compareOpenItems);
  dueToday.sort(compareOpenItems);
  upcoming.sort(compareOpenItems);
  completed.sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""));

  return {
    overdue,
    today: dueToday,
    upcoming,
    completed,
    counts: {
      overdue: overdue.length,
      today: dueToday.length,
      upcoming: upcoming.length,
      completed: completed.length,
      openTotal: overdue.length + dueToday.length + upcoming.length,
    },
  };
}

/** Local reminder storage. Everything works offline; syncs optionally when connected. */
export class ReminderStore extends LocalList<Reminder> {
  constructor(storage: Storage) {
    super(storage, {
      key: "leadlens.reminders.v1",
      recoveryKey: "leadlens.reminders.unreadable",
      upgrade: (item) => ({
        ...item,
        leadId: item.leadId ?? null,
        title: typeof item.title === "string" ? item.title : "",
        note: typeof item.note === "string" ? item.note : "",
        dueDate: typeof item.dueDate === "string" ? item.dueDate : "",
        dueTime: isValidTimeString(item.dueTime) ? item.dueTime : null,
        completedAt: typeof item.completedAt === "string" && item.completedAt ? item.completedAt : null,
      }),
    });
  }

  add(input: NewReminder): Reminder {
    const title = input.title.trim();
    if (!title) throw new Error("Enter a reminder title.");
    if (!isValidDateString(input.dueDate)) throw new Error("Choose a valid due date.");
    const dueTime = input.dueTime?.trim() || null;
    if (dueTime !== null && !isValidTimeString(dueTime)) {
      throw new Error("Use 24-hour HH:MM time.");
    }
    const now = new Date().toISOString();
    const reminder: Reminder = {
      id: createId(),
      leadId: input.leadId ?? null,
      title,
      note: (input.note ?? "").trim(),
      dueDate: input.dueDate,
      dueTime,
      completedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.write([reminder, ...this.list()]);
    return reminder;
  }

  /** Records an already-completed item (for example, when a lead follow-up is marked done). */
  recordCompleted(input: NewReminder): Reminder {
    const now = new Date().toISOString();
    const reminder: Reminder = {
      id: createId(),
      leadId: input.leadId ?? null,
      title: input.title.trim() || "Follow up",
      note: (input.note ?? "").trim(),
      dueDate: isValidDateString(input.dueDate) ? input.dueDate : todayDay(),
      dueTime: isValidTimeString(input.dueTime) ? input.dueTime : null,
      completedAt: now,
      createdAt: now,
      updatedAt: now,
    };
    this.write([reminder, ...this.list()]);
    return reminder;
  }

  update(id: string, edits: Partial<NewReminder & { completedAt: string | null }>): void {
    const now = new Date().toISOString();
    this.write(
      this.list().map((item) => {
        if (item.id !== id) return item;
        const title = edits.title !== undefined ? edits.title.trim() : item.title;
        if (!title) throw new Error("Enter a reminder title.");
        const dueDate = edits.dueDate !== undefined ? edits.dueDate : item.dueDate;
        if (!isValidDateString(dueDate)) throw new Error("Choose a valid due date.");
        const rawTime = edits.dueTime !== undefined ? (edits.dueTime?.trim() || null) : item.dueTime;
        if (rawTime !== null && !isValidTimeString(rawTime)) {
          throw new Error("Use 24-hour HH:MM time.");
        }
        return {
          ...item,
          title,
          note: edits.note !== undefined ? edits.note.trim() : item.note,
          leadId: edits.leadId !== undefined ? edits.leadId : item.leadId,
          dueDate,
          dueTime: rawTime,
          completedAt: edits.completedAt !== undefined ? edits.completedAt : item.completedAt,
          updatedAt: now,
        };
      }),
    );
  }

  complete(id: string): void {
    const existing = this.list().find((item) => item.id === id);
    if (!existing || existing.completedAt) return;
    const now = new Date().toISOString();
    this.update(id, { completedAt: now });
  }

  reopen(id: string): void {
    const existing = this.list().find((item) => item.id === id);
    if (!existing || !existing.completedAt) return;
    this.update(id, { completedAt: null });
  }

  snooze(id: string, days = 1): void {
    const existing = this.list().find((item) => item.id === id);
    if (!existing) return;
    const base = existing.dueDate < todayDay() ? todayDay() : existing.dueDate;
    this.update(id, { dueDate: addDays(base, days), completedAt: null });
  }

  clearCompleted(): void {
    if (!this.list().some((item) => item.completedAt)) return;
    this.write(this.list().filter((item) => !item.completedAt));
  }
}

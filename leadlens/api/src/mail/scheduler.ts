import type { MailScheduleSettings } from "@leadlens/shared/mail";
import type { GmailErrorKind } from "./gmail-oauth";

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  weekday: number;
  hour: number;
  minute: number;
}

function zonedParts(date: Date, timezone: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const read = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const rawHour = Number(read("hour"));
  return {
    year: Number(read("year")),
    month: Number(read("month")),
    day: Number(read("day")),
    weekday: WEEKDAY_MAP[read("weekday")] ?? 0,
    hour: rawHour === 24 ? 0 : rawHour,
    minute: Number(read("minute")),
  };
}

/** YYYY-MM-DD in the user's configured IANA timezone (used for daily cap counting). */
export function localDayKey(timezone: string, date: Date = new Date()): string {
  const { year, month, day } = zonedParts(date, timezone);
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * True when `now` falls on an allowed day of week and at or after the configured send time
 * within a 2-hour sending window (or any time after `sendTime` on that local day so delayed
 * crons or retries still drain safely without exceeding the daily cap).
 */
export function isWithinScheduleWindow(settings: MailScheduleSettings, now: Date = new Date()): boolean {
  const local = zonedParts(now, settings.timezone);
  if (!settings.daysOfWeek.includes(local.weekday)) return false;
  const [targetHour = 9, targetMinute = 30] = settings.sendTime.split(":").map(Number);
  const nowMinutes = local.hour * 60 + local.minute;
  const targetMinutes = targetHour * 60 + targetMinute;
  return nowMinutes >= targetMinutes;
}

/** Computes the next matching local day/time slot as a UTC ISO timestamp. */
export function nextScheduledAt(settings: MailScheduleSettings, now: Date = new Date()): string {
  const [targetHour = 9, targetMinute = 30] = settings.sendTime.split(":").map(Number);
  const targetMinutes = targetHour * 60 + targetMinute;

  // Step forward in 15-minute increments up to 8 days to stay exact across DST shifts.
  const start = new Date(now.getTime());
  const rem = start.getUTCMinutes() % 15;
  if (rem !== 0 || start.getUTCSeconds() > 0 || start.getUTCMilliseconds() > 0) {
    start.setUTCMinutes(start.getUTCMinutes() + (15 - rem), 0, 0);
  }
  const maxSteps = 8 * 24 * 4;
  for (let i = 0; i <= maxSteps; i++) {
    const candidate = new Date(start.getTime() + i * 15 * 60 * 1000);
    const local = zonedParts(candidate, settings.timezone);
    if (!settings.daysOfWeek.includes(local.weekday)) continue;
    const mins = local.hour * 60 + local.minute;
    if (mins >= targetMinutes && mins < targetMinutes + 15) {
      return candidate.toISOString();
    }
  }
  return new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
}

/** Backoff delay before retrying a failed send. Quota errors wait a full hour. */
export function retryBackoffMs(attempts: number, kind: GmailErrorKind): number {
  if (kind === "quota_exceeded") return 60 * 60 * 1000;
  const step = Math.max(1, attempts);
  if (step === 1) return 5 * 60 * 1000;
  if (step === 2) return 15 * 60 * 1000;
  return 60 * 60 * 1000;
}

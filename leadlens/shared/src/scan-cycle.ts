/**
 * Anchor date + `months` in UTC, preserving the anchor's day-of-month or clamping to that
 * month's last day (e.g. Jan 31 -> Feb 28 / Feb 29 -> Mar 31 without drifting).
 */
export function addMonthsAnchored(anchor: Date, months: number): Date {
  const rawMonth = anchor.getUTCMonth() + months;
  const targetYear = anchor.getUTCFullYear() + Math.floor(rawMonth / 12);
  const targetMonth = ((rawMonth % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const day = Math.min(anchor.getUTCDate(), lastDay);
  return new Date(
    Date.UTC(
      targetYear,
      targetMonth,
      day,
      anchor.getUTCHours(),
      anchor.getUTCMinutes(),
      anchor.getUTCSeconds(),
      anchor.getUTCMilliseconds(),
    ),
  );
}

export interface ScanCycle {
  /** Inclusive UTC start timestamp of the current monthly cycle. */
  start: string;
  /** Exclusive UTC end timestamp (when the cycle resets). */
  resetsAt: string;
}

/**
 * Computes the current monthly cycle `[start, resetsAt)` anchored to `anchorIso`
 * (for example `users.created_at`). Falls back to the UTC calendar month if `anchorIso`
 * is missing or invalid so callers never throw on malformed rows.
 * Guarantees `start <= now < resetsAt` for valid anchors, even under slight clock skew.
 */
export function currentMonthlyCycle(anchorIso: string | null | undefined, now: Date): ScanCycle {
  const anchorMs = anchorIso ? Date.parse(anchorIso) : Number.NaN;
  if (!Number.isFinite(anchorMs)) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth()));
    const resetsAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1));
    return { start: start.toISOString(), resetsAt: resetsAt.toISOString() };
  }

  const anchor = new Date(anchorMs);
  let months =
    (now.getUTCFullYear() - anchor.getUTCFullYear()) * 12 +
    (now.getUTCMonth() - anchor.getUTCMonth());

  let start = addMonthsAnchored(anchor, months);
  if (start.getTime() > now.getTime()) {
    months -= 1;
    start = addMonthsAnchored(anchor, months);
  }
  const resetsAt = addMonthsAnchored(anchor, months + 1);
  return { start: start.toISOString(), resetsAt: resetsAt.toISOString() };
}

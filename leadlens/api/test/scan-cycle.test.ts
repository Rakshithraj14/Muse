import { addMonthsAnchored, currentMonthlyCycle } from "@leadlens/shared/scan-cycle";
import { describe, expect, it } from "vitest";

describe("addMonthsAnchored", () => {
  it.each([
    ["2027-01-31T08:30:00.000Z", 1, "2027-02-28T08:30:00.000Z"],
    ["2027-01-31T08:30:00.000Z", 2, "2027-03-31T08:30:00.000Z"],
    ["2027-01-31T08:30:00.000Z", 3, "2027-04-30T08:30:00.000Z"],
    ["2027-01-31T08:30:00.000Z", 4, "2027-05-31T08:30:00.000Z"],
    ["2028-01-31T08:30:00.000Z", 1, "2028-02-29T08:30:00.000Z"],
    ["2028-01-31T08:30:00.000Z", 2, "2028-03-31T08:30:00.000Z"],
    ["2028-02-29T12:00:00.000Z", 1, "2028-03-29T12:00:00.000Z"],
    ["2028-02-29T12:00:00.000Z", 12, "2029-02-28T12:00:00.000Z"],
    ["2028-02-29T12:00:00.000Z", 48, "2032-02-29T12:00:00.000Z"],
    ["2026-12-31T23:59:59.999Z", 1, "2027-01-31T23:59:59.999Z"],
    ["2026-12-31T23:59:59.999Z", 2, "2027-02-28T23:59:59.999Z"],
    ["2027-01-15T10:00:00.000Z", -1, "2026-12-15T10:00:00.000Z"],
  ])("%s + %d months = %s", (anchor, months, expected) => {
    expect(addMonthsAnchored(new Date(anchor), months).toISOString()).toBe(expected);
  });
});

describe("currentMonthlyCycle", () => {
  it.each([
    [
      "Jan 31 signup, mid-Feb (non-leap)",
      "2027-01-31T09:00:00.000Z",
      "2027-02-15T00:00:00.000Z",
      "2027-01-31T09:00:00.000Z",
      "2027-02-28T09:00:00.000Z",
    ],
    [
      "Jan 31 signup, exact Feb 28 reset (non-leap)",
      "2027-01-31T09:00:00.000Z",
      "2027-02-28T09:00:00.000Z",
      "2027-02-28T09:00:00.000Z",
      "2027-03-31T09:00:00.000Z",
    ],
    [
      "Jan 31 signup, Feb 28 in leap year stays in cycle 0",
      "2028-01-31T09:00:00.000Z",
      "2028-02-28T23:59:59.999Z",
      "2028-01-31T09:00:00.000Z",
      "2028-02-29T09:00:00.000Z",
    ],
    [
      "Jan 31 signup, exact Feb 29 reset in leap year",
      "2028-01-31T09:00:00.000Z",
      "2028-02-29T09:00:00.000Z",
      "2028-02-29T09:00:00.000Z",
      "2028-03-31T09:00:00.000Z",
    ],
    [
      "Feb 29 leap-day signup in non-leap Feb next year",
      "2028-02-29T12:00:00.000Z",
      "2029-02-28T11:59:59.999Z",
      "2029-01-29T12:00:00.000Z",
      "2029-02-28T12:00:00.000Z",
    ],
    [
      "Feb 29 leap-day signup rolls to Mar 29 after non-leap Feb 28",
      "2028-02-29T12:00:00.000Z",
      "2029-02-28T12:00:00.000Z",
      "2029-02-28T12:00:00.000Z",
      "2029-03-29T12:00:00.000Z",
    ],
    [
      "Cross-year Dec 31 signup",
      "2026-12-31T23:00:00.000Z",
      "2027-01-01T00:00:00.000Z",
      "2026-12-31T23:00:00.000Z",
      "2027-01-31T23:00:00.000Z",
    ],
    [
      "Clock skewed slightly before created_at still brackets now",
      "2027-01-15T10:00:05.000Z",
      "2027-01-15T10:00:00.000Z",
      "2026-12-15T10:00:05.000Z",
      "2027-01-15T10:00:05.000Z",
    ],
  ])("%s", (_label, anchor, now, expectedStart, expectedResetsAt) => {
    expect(currentMonthlyCycle(anchor, new Date(now))).toEqual({
      start: expectedStart,
      resetsAt: expectedResetsAt,
    });
  });

  it.each([null, undefined, "", "invalid-date"])("falls back to UTC calendar month for %s", (bad) => {
    expect(currentMonthlyCycle(bad, new Date("2027-02-14T08:00:00.000Z"))).toEqual({
      start: "2027-02-01T00:00:00.000Z",
      resetsAt: "2027-03-01T00:00:00.000Z",
    });
  });
});

import type { LeadStatus } from "@leadlens/shared";

export const DEFAULT_STATUS: LeadStatus = "follow-up";

export const STATUS_LABELS: Record<LeadStatus, string> = {
  "follow-up": "Needs follow-up",
  contacted: "Followed up",
  connected: "Connected",
};

/** Background of the dot beside each status in a menu. */
const STATUS_DOTS: Record<LeadStatus, string> = {
  "follow-up": "bg-warning",
  contacted: "bg-muted",
  connected: "bg-success",
};

export const STATUSES = Object.keys(STATUS_LABELS) as LeadStatus[];

export const STATUS_OPTIONS = STATUSES.map((value) => ({
  value,
  label: STATUS_LABELS[value],
  dotClassName: STATUS_DOTS[value],
}));

/** Leads saved before statuses existed have none, so they start at the default. */
export function toStatus(value: unknown): LeadStatus {
  return STATUSES.find((status) => status === value) ?? DEFAULT_STATUS;
}

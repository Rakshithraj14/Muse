import type { LeadStatus } from "@leadlens/shared";

export const DEFAULT_STATUS: LeadStatus = "follow-up";

export const STATUS_LABELS: Record<LeadStatus, string> = {
  "follow-up": "Needs follow-up",
  contacted: "Followed up",
  connected: "Connected",
};

export const STATUSES = Object.keys(STATUS_LABELS) as LeadStatus[];

/** Leads saved before statuses existed have none, so they start at the default. */
export function toStatus(value: unknown): LeadStatus {
  return STATUSES.find((status) => status === value) ?? DEFAULT_STATUS;
}

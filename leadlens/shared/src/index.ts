/** ISO 8601 timestamp in UTC, e.g. "2026-12-31T09:30:00.000Z". */
export type IsoDateTime = string;

/** Contact fields read from a card. An empty string means "not found". */
export interface ContactFields {
  name: string;
  phone: string;
  email: string;
  company: string;
  website: string;
}

export interface Lead extends ContactFields {
  id: string;
  notes: string;
  /** Small JPEG of the card as a data URL. Missing when there is no photo. */
  thumbnail?: string;
  createdAt: IsoDateTime;
  updatedAt: IsoDateTime;
  /** Null while the lead exists only on the device (free tier). */
  workspaceId: string | null;
  /** User who scanned the card; null when there is no account (free tier). */
  scannedBy: string | null;
}

export type Plan = "free" | "pro" | "team";

export interface User {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  createdAt: IsoDateTime;
}

export interface Workspace {
  id: string;
  name: string;
  ownerId: string;
  plan: Plan;
  createdAt: IsoDateTime;
}

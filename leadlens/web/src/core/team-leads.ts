import type { LeadStatus, WorkspaceDetail, WorkspaceLead, WorkspaceMember } from "@leadlens/shared";
import type { WorkspaceMergeInput } from "@leadlens/shared/schemas";
import { CONTACT_KEYS } from "./lead-fields";
import { STATUSES } from "./lead-status";
import { dialNumber, samePhone } from "./phone";

export type MergeFields = WorkspaceMergeInput["fields"];
export type ContactKey = (typeof CONTACT_KEYS)[number];

/** The API refuses longer notes. */
export const MAX_NOTES = 10_000;

/** Lead ids are made on the device, so they are only unique per person. */
export function leadKey({ scannedBy, id }: Pick<WorkspaceLead, "scannedBy" | "id">): string {
  return `${scannedBy}/${id}`;
}

export interface DuplicateGroup {
  /** The same for the same leads, in whatever order they come. */
  key: string;
  leads: WorkspaceLead[];
  matches: Array<"phone" | "email">;
}

/** Leads that share a phone or email, directly or through a third one. Oldest first. */
export function groupDuplicates(leads: readonly WorkspaceLead[]): DuplicateGroup[] {
  const parent = leads.map((_, index) => index);
  const root = (index: number): number => (parent[index] === index ? index : (parent[index] = root(parent[index]!)));
  const links: Array<{ index: number; match: "phone" | "email" }> = [];
  const connect = (a: number, b: number, match: "phone" | "email") => {
    parent[root(a)] = root(b);
    links.push({ index: a, match });
  };

  // Only leads in the same bucket are compared, so that thousands of leads stay fast.
  const byEmail = new Map<string, number>();
  const byPhone = new Map<string, number[]>();
  leads.forEach((lead, index) => {
    const email = lead.email.trim().toLowerCase();
    if (email) {
      const first = byEmail.get(email);
      if (first === undefined) byEmail.set(email, index);
      else connect(index, first, "email");
    }
    // Numbers that differ only in their country code end the same.
    const ending = dialNumber(lead.phone).replace(/\D/g, "").slice(-8);
    if (!ending) return;
    const bucket = byPhone.get(ending) ?? [];
    for (const other of bucket) {
      if (samePhone(lead.phone, leads[other]!.phone)) connect(index, other, "phone");
    }
    byPhone.set(ending, [...bucket, index]);
  });

  const groups = new Map<number, DuplicateGroup>();
  for (const { index, match } of links) {
    const group = groups.get(root(index)) ?? { key: "", leads: [], matches: [] };
    if (!group.matches.includes(match)) group.matches.push(match);
    groups.set(root(index), group);
  }
  leads.forEach((lead, index) => groups.get(root(index))?.leads.push(lead));
  return [...groups.values()].map((group) => ({
    ...group,
    key: group.leads.map(leadKey).sort().join(" "),
    leads: group.leads.sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
  }));
}

/** The different values the leads have for a field, without blanks and other spellings of one number. */
export function choicesFor(leads: readonly WorkspaceLead[], key: ContactKey): string[] {
  const isSame = (a: string, b: string) =>
    key === "phone" ? samePhone(a, b) || a === b : a.toLowerCase() === b.toLowerCase();
  return leads.reduce<string[]>((values, lead) => {
    const value = lead[key].trim();
    return !value || values.some((other) => isSame(other, value)) ? values : [...values, value];
  }, []);
}

/** What the lead holds after the merge, before the user picks anything: nobody's details get lost. */
export function proposeMerge(keep: WorkspaceLead, others: readonly WorkspaceLead[]): MergeFields {
  const all = [keep, ...others];
  const lines = new Set(all.flatMap(({ notes }) => notes.split("\n").map((line) => line.trim()).filter(Boolean)));
  const furthest = Math.max(...all.map(({ status }) => STATUSES.indexOf(status)));
  const contact = Object.fromEntries(CONTACT_KEYS.map((key) => [key, choicesFor(all, key)[0] ?? ""]));
  return { ...(contact as Record<ContactKey, string>), notes: [...lines].join("\n"), status: STATUSES[furthest]! };
}

export interface MemberStats {
  userId: string;
  name: string;
  /** Null for someone who has left, whose leads stay with the team. */
  role: WorkspaceMember["role"] | null;
  total: number;
  /** Their leads that were merged into another one. Not part of `total`. */
  merged: number;
  byStatus: Record<LeadStatus, number>;
  lastLeadAt: string | null;
}

/** One row per member, also those without leads, and per person who has left. Most leads first. */
export function memberStats(members: readonly WorkspaceMember[], leads: readonly WorkspaceLead[]): MemberStats[] {
  const rows = new Map<string, MemberStats>();
  const rowOf = (userId: string, name: string, role: MemberStats["role"] = null) => {
    const row = rows.get(userId) ?? {
      userId, name, role, total: 0, merged: 0, byStatus: noStatuses(), lastLeadAt: null,
    };
    rows.set(userId, row);
    return row;
  };
  for (const { userId, name, email, role } of members) rowOf(userId, name || email, role);
  for (const lead of leads) {
    const row = rowOf(lead.scannedBy ?? "", lead.scannedByName);
    row.total++;
    row.byStatus[lead.status]++;
    if (!row.lastLeadAt || lead.createdAt > row.lastLeadAt) row.lastLeadAt = lead.createdAt;
    for (const { userId, name } of lead.mergedFrom) rowOf(userId, name).merged++;
  }
  return [...rows.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

export function countStatuses(leads: readonly Pick<WorkspaceLead, "status">[]): Record<LeadStatus, number> {
  const counts = noStatuses();
  for (const { status } of leads) counts[status]++;
  return counts;
}

const noStatuses = (): Record<LeadStatus, number> => ({ "follow-up": 0, contacted: 0, connected: 0 });

export type Role = WorkspaceMember["role"];
export const ROLE_LABELS: Record<Role, string> = { owner: "Owner", member: "Member" };

export function roleIn(workspace: WorkspaceDetail, userId: string | undefined): Role {
  return workspace.members.find((member) => member.userId === userId)?.role ?? "member";
}

/** Whether the owner has asked this user to take the team over. */
export function isOfferedTo({ transfer }: WorkspaceDetail, userId: string | undefined): boolean {
  return Boolean(transfer) && transfer?.toUserId === userId;
}

export type Invitation = { kind: "code"; code: string } | { kind: "team"; id: string };

/** The invite in the address "#/join?...", or null if the link was cut off or mistyped. */
export function readInvitation(options: URLSearchParams): Invitation | null {
  const isId = (value: string | null): value is string => /^[0-9a-f]{32}$/.test(value ?? "");
  const code = options.get("code");
  const id = options.get("team");
  if (isId(code)) return { kind: "code", code };
  return isId(id) ? { kind: "team", id } : null;
}

export function inviteUrl(origin: string, invitation: Invitation): string {
  return `${origin}/#/join?${invitation.kind === "code" ? `code=${invitation.code}` : `team=${invitation.id}`}`;
}

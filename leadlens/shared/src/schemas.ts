import { z } from "zod";
import type {
  Card,
  CompanyProfile,
  CompanyProfileDraft,
  Lead,
  LeadEvent,
  LeadStatus,
  PaidPlan,
} from "./index";

/** For the API to use the same copy of Zod as these schemas. */
export { z };

/** Ids are made on the device: 16 random bytes in hex. */
export const idSchema = z.string().regex(/^[0-9a-f]{32}$/, "Must be 32 lowercase hex characters");

const text = (max: number) => z.string().trim().max(max);
/** Always written with milliseconds, so times also compare correctly as text. */
const time = z.iso.datetime().transform((value) => new Date(value).toISOString());
const version = z.number().int().positive();

const statusSchema = z.enum(["follow-up", "contacted", "connected"] satisfies LeadStatus[]);
const scoreRatingSchema = z.enum(["hot", "warm", "cold"]);

export const leadScoreSchema = z.object({
  rating: scoreRatingSchema,
  points: z.number().int().min(0).max(100),
  why: text(1000).min(1),
  pitch: text(1000).min(1),
});

/**
 * Unknown keys are refused rather than ignored, so nothing a device sends is lost silently.
 * That includes `thumbnail` and `poster`: images do not belong in these requests.
 */
const leadFields = z.strictObject({
  name: text(500),
  phone: text(500),
  email: text(500),
  company: text(500),
  website: text(2000),
  notes: text(10_000),
  status: statusSchema,
  eventId: idSchema.nullable(),
  scoreRating: scoreRatingSchema.nullable().optional(),
  scorePoints: z.number().int().min(0).max(100).nullable().optional(),
  scoreWhy: text(1000).nullable().optional(),
  scorePitch: text(1000).nullable().optional(),
  scoreProfileHash: text(64).nullable().optional(),
});

const eventFields = z.strictObject({
  name: text(500).min(1),
  date: z.iso.date(),
  location: text(500),
});

const created = { id: idSchema, createdAt: time, updatedAt: time };
/** `version` is the copy the edit was made on, `updatedAt` when the user made it. */
const edited = { version, updatedAt: time };

export const leadCreateSchema = leadFields.extend(created);
export const leadPatchSchema = leadFields.partial().extend(edited);
export const eventCreateSchema = eventFields.extend(created);
export const eventPatchSchema = eventFields.partial().extend(edited);

/** The ID token that Google Sign-In gives the web app. */
export const googleSignInSchema = z.strictObject({ credential: z.string().min(1).max(10_000) });

export const paidPlanSchema = z.strictObject({ plan: z.enum(["pro", "team"] satisfies PaidPlan[]) });

export const companyProfileSchema = z.strictObject({
  company: text(200).min(1),
  offering: text(2000).min(1),
  idealCustomer: text(2000),
});

/**
 * Deterministic fingerprint of a company profile's trimmed contents so scored leads can tell
 * whether they were rated against the current profile or an older one.
 */
export function companyProfileFingerprint(profile: CompanyProfile): string {
  const canonical = JSON.stringify([
    profile.company.trim(),
    profile.offering.trim(),
    profile.idealCustomer.trim(),
  ]);
  let h1 = 0x811c9dc5;
  let h2 = 0x050c5d1f;
  for (let i = 0; i < canonical.length; i++) {
    const code = canonical.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ code, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}

export const scoreLeadSchema = z
  .strictObject({
    /** Optional client id so retrying the same request returns the same result and counts once. */
    id: idSchema.optional(),
    name: text(500).default(""),
    phone: text(500).default(""),
    email: text(500).default(""),
    company: text(500).default(""),
    website: text(2000).default(""),
  })
  .refine(
    ({ name, phone, email, company, website }) =>
      Boolean(name || phone || email || company || website),
    { message: "Provide at least one contact detail to score this lead." },
  );

const httpsUrlSchema = z.url({ protocol: /^https$/ });

/** True for a well-formed https:// URL without embedded credentials or custom ports. */
export function isHttpsWebsiteUrl(value: string): boolean {
  if (!httpsUrlSchema.safeParse(value).success) return false;
  if (value.includes("\\")) return false;
  const match = value.match(/^https:\/\/([^/?#]+)/i);
  const authority = match?.[1];
  if (!authority || authority.includes("@")) return false;
  const portMatch = authority.startsWith("[")
    ? authority.match(/^\[[^\]]+\](?::(\d+))?$/)
    : authority.match(/^[^:]+(?::(\d+))?$/);
  if (!portMatch) return false;
  if (portMatch[1] && portMatch[1] !== "443") return false;
  return true;
}

export const companyProfileLookupSchema = z.strictObject({
  company: text(200).min(1, "Enter a company name"),
  website: text(500)
    .refine((value) => value === "" || isHttpsWebsiteUrl(value), {
      message: "Enter a valid https:// website URL",
    })
    .optional()
    .transform((value) => (value ? value : undefined)),
});

export const companyProfileDraftSchema = z.object({
  company: text(200).min(1),
  what_they_sell: text(2000),
  ideal_customer: text(2000),
  industries: z.array(text(80).min(1)).max(8),
  confidence: z.enum(["high", "medium", "low"]),
  notes: text(1000),
});

/** First characters in base64 of each image format, from its first bytes. */
const IMAGE_STARTS = { "image/jpeg": "/9j/", "image/png": "iVBORw0KGgo", "image/webp": "UklGR" };

/** About 4 MB as an image. */
const MAX_IMAGE_CHARACTERS = 5_600_000;

export const scanSchema = z.strictObject({
  /** New for every photo. Sending the same one again returns the same result. */
  id: idSchema,
  image: z
    .strictObject({
      mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
      data: z.string().max(MAX_IMAGE_CHARACTERS).regex(/^[A-Za-z0-9+/]+={0,2}$/, "Must be base64"),
    })
    .refine(({ mimeType, data }) => data.startsWith(IMAGE_STARTS[mimeType]), "Not an image of this type"),
});

/** A photo that was read on the device. Made once per photo, so that sending it again counts once. */
export const ocrScanSchema = z.strictObject({ id: idSchema });

export const slugSchema = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lowercase letters, digits and single hyphens")
  .min(3)
  .max(60);

/** "" or an address that is safe as a link. The scheme may be missing, as on printed cards. */
const website = text(500).regex(
  /^((https?:\/\/)?[^\s/:@?#\\]+\.[^\s/:@?#\\]+(:\d+)?([/?#]\S*)?)?$/i,
  "Must be a web address",
);
const email = z.union([z.literal(""), z.email("Enter a full email address").max(320)]);

const HIDEABLE = ["title", "company", "phone", "email", "website", "location", "bio"] as const;

export const cardSchema = z.strictObject({
  slug: slugSchema,
  visibility: z.enum(["public", "unlisted", "private"]),
  hiddenFields: z.array(z.enum(HIDEABLE)).max(HIDEABLE.length),
  leadForm: z.boolean(),
  name: text(120).min(1),
  title: text(120),
  company: text(160),
  phone: text(60),
  email: z.string().trim().pipe(email),
  website,
  location: text(160),
  bio: text(400),
});

/** What a visitor leaves on somebody's card. Also checked in the browser, so messages are shown. */
export const cardLeadSchema = z
  .strictObject({
    /** Made once per form, so that sending again after a lost answer makes no second lead. */
    id: idSchema,
    name: z.string().trim().min(1, "Enter your name").max(120, "Use at most 120 characters"),
    phone: z.string().trim().max(60, "Use at most 60 characters").regex(/^$|(\D*\d){5}/, "Enter a full phone number"),
    email: z.string().trim().pipe(email),
    company: z.string().trim().max(160, "Use at most 160 characters"),
    note: z.string().trim().max(1000, "Use at most 1,000 characters"),
  })
  .refine(({ phone, email }) => phone || email, {
    message: "Enter a phone number or an email",
    path: ["phone"],
    // Also reported next to other mistakes, not only once those are fixed.
    when: ({ value }) => ["phone", "email"].every((key) => typeof (value as Record<string, unknown>)?.[key] === "string"),
  });

export const followUpDaySchema = z.union([z.literal(0), z.literal(3), z.literal(7)]);

export const followUpDraftPatchSchema = z
  .strictObject({
    subject: text(200).min(1, "Enter a subject").optional(),
    body: text(10_000).min(1, "Enter a message").optional(),
  })
  .refine(({ subject, body }) => subject !== undefined || body !== undefined, {
    message: "Provide a subject or body to update",
  });

export const workspaceCreateSchema = z.strictObject({
  /** Made once per form, so that sending again after a lost answer makes no second workspace. */
  id: idSchema.optional(),
  name: text(120).min(1, "Enter a workspace name"),
});

export const workspaceInviteSchema = z.strictObject({
  email: z.string().trim().pipe(z.email("Enter a valid email address").max(320)),
  /** Everyone joins as a member. Only still accepted because older copies of the app send it. */
  role: z.literal("member").optional(),
});

/** The member who is offered the team. */
export const workspaceTransferSchema = z.strictObject({ userId: text(100).min(1) });

/** A lead of the shared pool in the version the user saw. Lead ids are only unique per user. */
const poolLeadSchema = z.strictObject({ scannedBy: text(100).min(1), id: idSchema, version });

export const workspaceMergeSchema = z
  .strictObject({
    keep: poolLeadSchema,
    duplicates: z.array(poolLeadSchema).min(1).max(20),
    /** What the kept lead holds afterwards. */
    fields: leadFields
      .pick({ name: true, phone: true, email: true, company: true, website: true, notes: true, status: true }),
  })
  .refine(
    ({ keep, duplicates }) =>
      new Set([keep, ...duplicates].map(({ scannedBy, id }) => `${scannedBy}/${id}`)).size === duplicates.length + 1,
    { message: "Each lead can only be given once", path: ["duplicates"] },
  );
export type WorkspaceMergeInput = z.output<typeof workspaceMergeSchema>;

export const crmPushSchema = z.strictObject({
  provider: z.enum(["hubspot", "zoho", "sheets"]),
  leadIds: z.array(idSchema).min(1).max(200),
});

export const enrichLeadSchema = z.strictObject({
  company: text(200).optional(),
  website: text(500).optional(),
  email: text(320).optional(),
});

export type LeadFieldsInput = z.output<typeof leadFields>;
export type EventFieldsInput = z.output<typeof eventFields>;

// Fails to compile when the schemas and the shared types drift apart.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
true satisfies Same<LeadFieldsInput, Pick<Lead, keyof LeadFieldsInput>>;
true satisfies Same<EventFieldsInput, Pick<LeadEvent, keyof EventFieldsInput>>;
true satisfies Same<z.output<typeof statusSchema>, LeadStatus>;
true satisfies Same<z.output<typeof companyProfileSchema>, CompanyProfile>;
true satisfies Same<z.output<typeof companyProfileDraftSchema>, CompanyProfileDraft>;
true satisfies Same<z.output<typeof cardSchema>, Card>;

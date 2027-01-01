import { z } from "zod";
import type {
  Card,
  CompanyProfile,
  CompanyProfileDraft,
  CrmFieldMappingMap,
  EventAiSummary,
  Lead,
  LeadEvent,
  LeadStatus,
  LeadVoiceNote,
  MessageMatrix,
  PaidPlan,
  PushSubscriptionInput,
  Reminder,
  ScoringCriteriaConfig,
} from "./index";
import { CRM_PROVIDER_IDS, isSafeTargetFieldName } from "./crm";
import type { MailScheduleSettings, RatingMailTemplates } from "./mail";
import { isValidTimezone } from "./mail";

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

export const scoringBreakdownItemSchema = z.object({
  id: text(60).optional(),
  name: text(80).min(1),
  score: z.number().int().min(0).max(100),
  maxPoints: z.number().int().min(0).max(100),
  note: text(300),
});

export const leadScoreSchema = z.object({
  rating: scoreRatingSchema,
  points: z.number().int().min(0).max(100),
  why: text(1000).min(1),
  pitch: text(1000).min(1),
  breakdown: z.array(scoringBreakdownItemSchema).max(12).optional(),
});

export const leadVoiceNoteSchema = z.strictObject({
  id: idSchema,
  text: text(2000).min(1, "Enter voice note text"),
  label: text(40).optional(),
  createdAt: time,
});

export const MAX_VOICE_NOTES_PER_LEAD = 50;

export function safeParseVoiceNotes(raw: string | null | undefined): LeadVoiceNote[] | null {
  if (!raw) return null;
  try {
    const parsed = z.array(leadVoiceNoteSchema).max(MAX_VOICE_NOTES_PER_LEAD).safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * The notes of both lists, oldest first. Used when two devices changed the same lead, so that
 * neither loses a note. Above the limit, the newest ones stay.
 */
export function joinVoiceNotes(
  a: readonly LeadVoiceNote[] | null | undefined,
  b: readonly LeadVoiceNote[] | null | undefined,
): LeadVoiceNote[] | null {
  const byId = new Map([...(a ?? []), ...(b ?? [])].map((note) => [note.id, note]));
  const joined = [...byId.values()].sort(
    (x, y) => x.createdAt.localeCompare(y.createdAt) || x.id.localeCompare(y.id),
  );
  return joined.length > 0 ? joined.slice(-MAX_VOICE_NOTES_PER_LEAD) : null;
}

type VoiceNotes = readonly LeadVoiceNote[] | null | undefined;

/** Joins two lists that were changed apart, without the notes either side deleted since `base`. */
export function mergeVoiceNotes(base: VoiceNotes, mine: VoiceNotes, theirs: VoiceNotes): LeadVoiceNote[] | null {
  const [before, here, there] = [base, mine, theirs].map((list) => new Set((list ?? []).map(({ id }) => id))) as [
    Set<string>,
    Set<string>,
    Set<string>,
  ];
  const isKept = ({ id }: LeadVoiceNote) => !before.has(id) || (here.has(id) && there.has(id));
  return joinVoiceNotes(theirs?.filter(isKept), mine?.filter(isKept));
}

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
  followUpDate: z.iso.date("Choose a valid follow-up date").nullable().optional(),
  scoreRating: scoreRatingSchema.nullable().optional(),
  scorePoints: z.number().int().min(0).max(100).nullable().optional(),
  scoreWhy: text(1000).nullable().optional(),
  scorePitch: text(1000).nullable().optional(),
  scoreBreakdown: z.array(scoringBreakdownItemSchema).max(12).nullable().optional(),
  scoreProfileHash: text(64).nullable().optional(),
  voiceNotes: z.array(leadVoiceNoteSchema).max(MAX_VOICE_NOTES_PER_LEAD).nullable().optional(),
  isFavorite: z.boolean().optional(),
  archivedAt: time.nullable().optional(),
});

export const eventAiSummarySchema = z.strictObject({
  overview: text(1500).min(1),
  highlights: z.array(text(300).min(1)).max(8),
  followUpFocus: text(1000).min(1),
  generatedAt: time,
  leadCount: z.number().int().min(0),
  hotCount: z.number().int().min(0),
  warmCount: z.number().int().min(0),
  coldCount: z.number().int().min(0),
});

export function safeParseEventSummary(raw: string | null | undefined): EventAiSummary | null {
  if (!raw) return null;
  try {
    const parsed = eventAiSummarySchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const eventFields = z.strictObject({
  name: text(500).min(1),
  date: z.iso.date(),
  location: text(500),
  aiSummary: eventAiSummarySchema.nullable().optional(),
});

export const reminderTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour HH:MM time");

const reminderFields = z.strictObject({
  leadId: idSchema.nullable(),
  title: text(200).min(1, "Enter a reminder title"),
  note: text(2000),
  dueDate: z.iso.date("Choose a valid date"),
  dueTime: reminderTimeSchema.nullable(),
  completedAt: time.nullable(),
});

const created = { id: idSchema, createdAt: time, updatedAt: time };
/** `version` is the copy the edit was made on, `updatedAt` when the user made it. */
const edited = { version, updatedAt: time };

export const leadCreateSchema = leadFields.extend(created);
export const leadPatchSchema = leadFields.partial().extend(edited);
export const eventCreateSchema = eventFields.extend(created);
export const eventPatchSchema = eventFields.partial().extend(edited);
export const reminderCreateSchema = reminderFields.extend(created);
export const reminderPatchSchema = reminderFields.partial().extend(edited);

/** The ID token that Google Sign-In gives the web app. */
export const googleSignInSchema = z.strictObject({ credential: z.string().min(1).max(10_000) });

export const paidPlanSchema = z.strictObject({ plan: z.enum(["pro", "team"] satisfies PaidPlan[]) });

export const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "Use a 6-digit hex colour like #ff6a00");

const optionalBrandColorSchema = z
  .union([z.literal(""), hexColorSchema])
  .transform((value) => (value ? value.toLowerCase() : undefined))
  .optional();

export const companyProfileSchema = z.strictObject({
  company: text(200).min(1),
  offering: text(2000).min(1),
  idealCustomer: text(2000),
  brandColor: optionalBrandColorSchema,
});

export const scoringCriterionSchema = z.strictObject({
  id: text(60).min(1).regex(/^[a-zA-Z0-9_-]+$/, "Use letters, digits, hyphens or underscores"),
  name: text(80).min(1, "Enter a criterion name"),
  guidance: text(400),
  points: z.number().int("Use a whole number").min(0, "Must be 0 or more").max(100, "Must be 100 or less"),
});

export const scoringCriteriaConfigSchema = z
  .strictObject({
    criteria: z
      .array(scoringCriterionSchema)
      .min(1, "Keep at least one criterion")
      .max(12, "Use at most 12 criteria"),
    mode: z.enum(["default", "custom", "ai"]),
  })
  .superRefine((config, ctx) => {
    const total = config.criteria.reduce((sum, item) => sum + item.points, 0);
    if (total !== 100) {
      ctx.addIssue({
        code: "custom",
        path: ["criteria"],
        message: `Total points must equal 100 (currently ${total}).`,
      });
    }
    const seen = new Set<string>();
    config.criteria.forEach((item, index) => {
      const key = item.name.trim().toLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: ["criteria", index, "name"],
          message: "Criterion names must be unique.",
        });
      }
      seen.add(key);
    });
  });

export const messageTemplateSchema = z.strictObject({
  subject: text(240),
  body: text(4000).min(1, "Enter a message body"),
});

export const messageMatrixSchema = z.strictObject({
  hot: z.strictObject({ email: messageTemplateSchema, whatsapp: messageTemplateSchema }),
  warm: z.strictObject({ email: messageTemplateSchema, whatsapp: messageTemplateSchema }),
  cold: z.strictObject({ email: messageTemplateSchema, whatsapp: messageTemplateSchema }),
});

/**
 * Deterministic fingerprint of a company profile's trimmed contents (and optional non-default
 * scoring criteria) so scored leads can tell whether they were rated against the current setup.
 */
export function companyProfileFingerprint(
  profile: CompanyProfile,
  scoring?: ScoringCriteriaConfig | null,
): string {
  const parts: unknown[] = [
    profile.company.trim(),
    profile.offering.trim(),
    profile.idealCustomer.trim(),
  ];
  if (scoring && scoring.mode !== "default") {
    parts.push(
      scoring.mode,
      scoring.criteria.map((c) => [c.name.trim(), c.guidance.trim(), c.points]),
    );
  }
  const canonical = JSON.stringify(parts);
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

/** Poster photo sent to `POST /ai/event-poster`. Reuses the same magic-byte and size checks. */
export const eventPosterSchema = scanSchema;

export const eventSummaryRequestSchema = z.strictObject({
  id: idSchema,
  eventId: idSchema,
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

const HIDEABLE = [
  "title",
  "company",
  "phone",
  "email",
  "website",
  "location",
  "bio",
  "linkedin",
  "calendly",
  "photoUrl",
] as const;

const SAFE_LOGO_DATA_URL = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/** "" or a safe https:// URL or small base64 raster data URL (no SVG/script). */
const safeImageUrlSchema = (tooLargeMessage: string, invalidMessage: string) =>
  z
    .string()
    .trim()
    .max(140_000, tooLargeMessage)
    .refine(
      (value) => value === "" || isHttpsWebsiteUrl(value) || SAFE_LOGO_DATA_URL.test(value),
      invalidMessage,
    )
    .transform((value) => (value ? value : undefined))
    .optional();

const logoUrlSchema = safeImageUrlSchema(
  "Logo image is too large (max ~100 KB)",
  "Use an https:// image URL or upload a PNG/JPEG/WebP logo",
);

const photoUrlSchema = safeImageUrlSchema(
  "Profile photo is too large (max ~100 KB)",
  "Use an https:// image URL or upload a PNG/JPEG/WebP photo",
);

const linkedinSchema = z
  .string()
  .trim()
  .max(240, "Use at most 240 characters")
  .refine(
    (value) =>
      value === "" ||
      /^((https?:\/\/)?(www\.)?linkedin\.com\/[a-zA-Z0-9._~:/?#[\]@!$&'()*+,;=-]+|[a-zA-Z0-9._%-]+)$/i.test(
        value,
      ),
    "Enter a LinkedIn profile URL or handle",
  )
  .transform((value) => (value ? value : undefined))
  .optional();

const calendlySchema = z
  .string()
  .trim()
  .max(300, "Use at most 300 characters")
  .refine(
    (value) => {
      if (value === "") return true;
      if (value.includes("\\") || value.includes("@") || /\s/.test(value)) return false;
      return /^(?:https?:\/\/)?(?:www\.)?calendly\.com\/[^\s?#]+(?:[?#]\S*)?$/i.test(value);
    },
    "Enter a Calendly booking link like calendly.com/your-name",
  )
  .transform((value) => (value ? value : undefined))
  .optional();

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
  linkedin: linkedinSchema,
  calendly: calendlySchema,
  photoUrl: photoUrlSchema,
  brandColor: optionalBrandColorSchema,
  logoUrl: logoUrlSchema,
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

export const crmProviderSchema = z.enum(
  CRM_PROVIDER_IDS as unknown as [
    "salesforce",
    "pipedrive",
    "hubspot",
    "zoho",
    "sheets",
  ],
);

const crmTargetFieldSchema = z
  .string()
  .trim()
  .max(80, "Field name must be 80 characters or fewer")
  .refine(
    isSafeTargetFieldName,
    "Use letters, numbers, spaces, dots, hyphens, or underscores only (no reserved names).",
  );

export const crmFieldMappingMapSchema = z.strictObject({
  name: crmTargetFieldSchema.optional(),
  firstName: crmTargetFieldSchema.optional(),
  lastName: crmTargetFieldSchema.optional(),
  company: crmTargetFieldSchema.optional(),
  phone: crmTargetFieldSchema.optional(),
  email: crmTargetFieldSchema.optional(),
  website: crmTargetFieldSchema.optional(),
  status: crmTargetFieldSchema.optional(),
  rating: crmTargetFieldSchema.optional(),
  eventName: crmTargetFieldSchema.optional(),
  notes: crmTargetFieldSchema.optional(),
  voiceContext: crmTargetFieldSchema.optional(),
  createdAt: crmTargetFieldSchema.optional(),
});

export const crmFieldMappingSaveSchema = z.strictObject({
  provider: crmProviderSchema,
  mapping: crmFieldMappingMapSchema,
});

export const crmPushSchema = z.strictObject({
  provider: crmProviderSchema,
  leadIds: z.array(idSchema).min(1).max(200),
  mapping: crmFieldMappingMapSchema.optional(),
});

true satisfies Same<z.output<typeof crmFieldMappingMapSchema>, CrmFieldMappingMap>;

export const enrichLeadSchema = z.strictObject({
  company: text(200).optional(),
  website: text(500).optional(),
  email: text(320).optional(),
});

const base64UrlKey = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .regex(/^[A-Za-z0-9_-]+={0,2}$/, "Must be base64url encoded");

export const pushSubscriptionSchema = z.strictObject({
  endpoint: z
    .string()
    .trim()
    .min(1, "Missing push endpoint")
    .max(2048, "Push endpoint is too long")
    .refine(isHttpsWebsiteUrl, "Push endpoint must be a valid https:// URL"),
  keys: z.strictObject({
    p256dh: base64UrlKey(16, 200),
    auth: base64UrlKey(8, 100),
  }),
  userAgent: text(300).optional(),
});

export const pushUnsubscribeSchema = z.strictObject({
  endpoint: z.string().trim().min(1).max(2048),
});

export type LeadFieldsInput = z.output<typeof leadFields>;
export type EventFieldsInput = z.output<typeof eventFields>;
export type ReminderFieldsInput = z.output<typeof reminderFields>;

// Fails to compile when the schemas and the shared types drift apart.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
true satisfies Same<LeadFieldsInput, Pick<Lead, keyof LeadFieldsInput>>;
true satisfies Same<EventFieldsInput, Pick<LeadEvent, keyof EventFieldsInput>>;
true satisfies Same<ReminderFieldsInput, Pick<Reminder, keyof ReminderFieldsInput>>;
true satisfies Same<z.output<typeof pushSubscriptionSchema>, PushSubscriptionInput>;
true satisfies Same<z.output<typeof statusSchema>, LeadStatus>;
true satisfies Same<z.output<typeof companyProfileSchema>, CompanyProfile>;
true satisfies Same<z.output<typeof companyProfileDraftSchema>, CompanyProfileDraft>;
true satisfies Same<z.output<typeof cardSchema>, Card>;
true satisfies Same<z.output<typeof scoringCriteriaConfigSchema>, ScoringCriteriaConfig>;
true satisfies Same<z.output<typeof messageMatrixSchema>, MessageMatrix>;

const optionalSafeLinkSchema = z
  .string()
  .trim()
  .max(500, "Link is too long")
  .refine(
    (value) => value === "" || isHttpsWebsiteUrl(value),
    "Enter a valid https:// link",
  );

export const mailSenderLinksSchema = z.strictObject({
  website: optionalSafeLinkSchema,
  whatsapp: optionalSafeLinkSchema,
  calendly: optionalSafeLinkSchema,
});

export const mailScheduleSettingsSchema = z.strictObject({
  enabled: z.boolean(),
  daysOfWeek: z
    .array(z.number().int().min(0).max(6))
    .min(1, "Pick at least one sending day")
    .max(7)
    .transform((days) => [...new Set(days)]),
  sendTime: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour HH:MM time"),
  timezone: z
    .string()
    .trim()
    .min(1, "Choose a timezone")
    .max(80)
    .refine(isValidTimezone, "Choose a valid IANA timezone"),
  dailyCap: z
    .number()
    .int("Use a whole number")
    .min(1, "Daily cap must be at least 1")
    .max(200, "Daily cap cannot exceed 200"),
  ratings: z
    .array(scoreRatingSchema)
    .min(1, "Choose at least one rating")
    .max(3)
    .transform((list) => [...new Set(list)]),
  previewConfirmedAt: time.nullable().optional().transform((v) => v ?? null),
  unsubscribeText: text(400).min(10, "Include a clear unsubscribe line"),
  links: mailSenderLinksSchema,
});

export const ratingMailTemplateSchema = z.strictObject({
  subject: text(240).min(1, "Enter a subject line"),
  body: text(4000).min(1, "Enter an email body"),
});

export const ratingMailTemplatesSchema = z.strictObject({
  hot: ratingMailTemplateSchema,
  warm: ratingMailTemplateSchema,
  cold: ratingMailTemplateSchema,
});

export const gmailConnectCodeSchema = z.strictObject({
  code: z.string().trim().min(1, "Missing authorization code").max(4096),
  redirectUri: z
    .string()
    .trim()
    .min(1, "Missing redirect URI")
    .max(500)
    .refine(
      (value) =>
        isHttpsWebsiteUrl(value) ||
        /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/[^\s?#]*)?$/i.test(value),
      "Invalid redirect URI",
    ),
  state: z.string().trim().min(8, "Missing OAuth state").max(200),
});

export const mailPreviewSchema = z.strictObject({
  leadId: idSchema.nullable().optional(),
  rating: scoreRatingSchema.optional(),
});

export const mailEnqueueSchema = z.strictObject({
  leadIds: z.array(idSchema).min(1, "Select at least one lead").max(200).optional(),
  rating: scoreRatingSchema.optional(),
  scheduledFor: time.optional(),
  sendNow: z.boolean().optional(),
});

export const mailSuppressionAddSchema = z.strictObject({
  email: z.string().trim().pipe(z.email("Enter a valid email address").max(320)),
  reason: z.enum(["unsubscribe", "bounce", "manual", "reply"]).default("manual"),
  source: text(120).optional().default("manual"),
});

export const mailSuppressionDeleteSchema = z.strictObject({
  email: z.string().trim().pipe(z.email("Enter a valid email address").max(320)),
});

true satisfies Same<z.output<typeof mailScheduleSettingsSchema>, MailScheduleSettings>;
true satisfies Same<z.output<typeof ratingMailTemplatesSchema>, RatingMailTemplates>;

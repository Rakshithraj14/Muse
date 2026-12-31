import { z } from "zod";
import type { Lead, LeadEvent, LeadStatus } from "./index";

/** For the API to use the same copy of Zod as these schemas. */
export { z };

/** Ids are made on the device: 16 random bytes in hex. */
export const idSchema = z.string().regex(/^[0-9a-f]{32}$/, "Must be 32 lowercase hex characters");

const text = (max: number) => z.string().trim().max(max);
/** Always written with milliseconds, so times also compare correctly as text. */
const time = z.iso.datetime().transform((value) => new Date(value).toISOString());
const version = z.number().int().positive();

const statusSchema = z.enum(["follow-up", "contacted", "connected"] satisfies LeadStatus[]);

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

export type LeadFieldsInput = z.output<typeof leadFields>;
export type EventFieldsInput = z.output<typeof eventFields>;

// Fails to compile when the schemas and the shared types drift apart.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
true satisfies Same<LeadFieldsInput, Pick<Lead, keyof LeadFieldsInput>>;
true satisfies Same<EventFieldsInput, Pick<LeadEvent, keyof EventFieldsInput>>;
true satisfies Same<z.output<typeof statusSchema>, LeadStatus>;

import { cardLeadSchema, type z } from "@leadlens/shared/schemas";
import { createId } from "./local-list";

export type CardDetails = z.output<typeof cardLeadSchema>;
export type CardDraft = Omit<CardDetails, "id">;
export type CardErrors = Partial<Record<keyof CardDraft, string>>;

export const EMPTY_DRAFT: CardDraft = { name: "", phone: "", email: "", company: "", note: "" };

/** Checks one filled-in form and numbers it, so that sending it twice makes one lead. */
export function newSubmission() {
  let id = createId();
  let last: string | null = null;
  return {
    prepare(draft: CardDraft): { details: CardDetails | null; errors: CardErrors } {
      const result = cardLeadSchema.safeParse({ id, ...draft });
      if (!result.success) {
        const errors: CardErrors = {};
        for (const { path, message } of result.error.issues) errors[path[0] as keyof CardDraft] ??= message;
        return { details: null, errors };
      }
      // Changed after a try that may have arrived: the API would keep the first version.
      const content = JSON.stringify({ ...result.data, id: null });
      if (last !== null && last !== content) id = createId();
      last = content;
      return { details: { ...result.data, id }, errors: {} };
    },
  };
}

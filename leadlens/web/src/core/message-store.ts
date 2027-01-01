import type { Lead, LeadScore, MessageChannel, MessageMatrix, MessageTemplate } from "@leadlens/shared";
import {
  cloneDefaultMessageMatrix,
  defaultMessageTemplate,
  renderMessageTemplate,
  voiceNotesForMessage,
} from "@leadlens/shared/messages";
import { messageMatrixSchema } from "@leadlens/shared/schemas";
import { greetingName } from "./lead-actions";

export const MESSAGES_STORAGE_KEY = "leadlens.messages.v1";

export interface MessageTemplateStore {
  get: () => MessageMatrix;
  set: (matrix: MessageMatrix) => boolean;
  updateCell: (rating: LeadScore["rating"], channel: MessageChannel, template: MessageTemplate) => boolean;
  resetCell: (rating: LeadScore["rating"], channel: MessageChannel) => boolean;
  resetAll: () => boolean;
  subscribe: (listener: () => void) => () => void;
  notify: () => void;
}

/** Reactive local store for the Hot/Warm/Cold x Email/WhatsApp template matrix. */
export function createMessageTemplateStore(
  storage: Storage,
  key = MESSAGES_STORAGE_KEY,
): MessageTemplateStore {
  const listeners = new Set<() => void>();
  let memoryValue: MessageMatrix | null = null;
  let cachedRaw: string | null | undefined = undefined;
  let cachedValue: MessageMatrix | null = null;

  function readStorage(): MessageMatrix {
    let raw: string | null = null;
    try {
      raw = storage.getItem(key);
    } catch {
      // Storage unavailable: keep a stable cached default snapshot for useSyncExternalStore.
    }
    if (cachedValue !== null && raw === cachedRaw) return cachedValue;
    cachedRaw = raw;
    if (!raw) {
      cachedValue = cloneDefaultMessageMatrix();
      return cachedValue;
    }
    try {
      const parsed = messageMatrixSchema.safeParse(JSON.parse(raw));
      if (parsed.success) {
        cachedValue = parsed.data;
        return cachedValue;
      }
    } catch {
      // Corrupted JSON falls back cleanly to a stable default snapshot.
    }
    cachedValue = cloneDefaultMessageMatrix();
    return cachedValue;
  }

  function persist(next: MessageMatrix): boolean {
    const parsed = messageMatrixSchema.safeParse(next);
    if (!parsed.success) return false;
    memoryValue = parsed.data;
    let saved = false;
    try {
      storage.setItem(key, JSON.stringify(parsed.data));
      saved = true;
    } catch (error) {
      console.warn("Could not save message templates; keeping for this session only.", error);
    }
    notify();
    return saved;
  }

  function notify() {
    for (const listener of listeners) listener();
  }

  return {
    get() {
      return memoryValue ?? readStorage();
    },
    set(matrix) {
      return persist(matrix);
    },
    updateCell(rating, channel, template) {
      const current = this.get();
      const next: MessageMatrix = {
        ...current,
        [rating]: {
          ...current[rating],
          [channel]: { ...template },
        },
      };
      return persist(next);
    },
    resetCell(rating, channel) {
      return this.updateCell(rating, channel, defaultMessageTemplate(rating, channel));
    },
    resetAll() {
      const defaults = cloneDefaultMessageMatrix();
      memoryValue = defaults;
      let cleared = false;
      try {
        storage.removeItem(key);
        cleared = true;
      } catch (error) {
        console.warn("Could not clear message templates from storage.", error);
      }
      notify();
      return cleared;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify,
  };
}

/**
 * Renders the matching matrix template for a scored lead. Returns null when the lead has no rating
 * yet so callers fall back cleanly to the generic intro draft.
 */
export function renderLeadMatrixMessage(
  matrix: MessageMatrix,
  lead: Pick<Lead, "name" | "company" | "scoreRating" | "scorePitch" | "scorePoints" | "voiceNotes">,
  channel: MessageChannel,
  options: { eventName?: string; senderName?: string; senderCompany?: string } = {},
): MessageTemplate | null {
  if (!lead.scoreRating) return null;
  const template = matrix[lead.scoreRating][channel];
  return renderMessageTemplate(template, {
    first_name: greetingName(lead.name),
    name: lead.name,
    company: lead.company,
    event: options.eventName,
    sender_name: options.senderName,
    sender_company: options.senderCompany,
    pitch: lead.scorePitch ?? "",
    score: lead.scorePoints ?? "",
    // Only used where the user has put the placeholder into the template.
    voice_context: voiceNotesForMessage(lead.voiceNotes),
  });
}

export type EmailClient = "gmail" | "outlook" | "yahoo" | "mailto";

export interface EmailDraft {
  to: string;
  subject?: string;
  body?: string;
}

export interface EmailClientOption {
  readonly value: EmailClient;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
  readonly badge: string;
  readonly isWebmail: boolean;
}

export const EMAIL_CLIENT_STORAGE_KEY = "leadlens.emailClient";

export const EMAIL_CLIENT_OPTIONS: ReadonlyArray<EmailClientOption> = [
  {
    value: "gmail",
    label: "Gmail",
    shortLabel: "Gmail",
    description: "Opens a compose tab in Gmail",
    badge: "G",
    isWebmail: true,
  },
  {
    value: "outlook",
    label: "Outlook",
    shortLabel: "Outlook",
    description: "Opens a compose tab in Outlook",
    badge: "O",
    isWebmail: true,
  },
  {
    value: "yahoo",
    label: "Yahoo Mail",
    shortLabel: "Yahoo",
    description: "Opens a compose tab in Yahoo Mail",
    badge: "Y",
    isWebmail: true,
  },
  {
    value: "mailto",
    label: "Device default",
    shortLabel: "Mail app",
    description: "Opens your phone or computer mail app",
    badge: "M",
    isWebmail: false,
  },
];

export function isEmailClient(value: unknown): value is EmailClient {
  return value === "gmail" || value === "outlook" || value === "yahoo" || value === "mailto";
}

export function emailClientOption(client: EmailClient): EmailClientOption {
  return EMAIL_CLIENT_OPTIONS.find((option) => option.value === client) ?? EMAIL_CLIENT_OPTIONS[3]!;
}

function encodeParam(value: string): string {
  return encodeURIComponent(value.replace(/\r\n?/g, "\n"));
}

function encodeAddress(email: string): string {
  // Keep "@" readable in mailto paths while encoding ?, &, =, newlines, and spaces.
  return encodeURIComponent(email).replace(/%40/g, "@");
}

/**
 * Builds a prefilled compose URL for Gmail, Outlook, Yahoo Mail, or device default (mailto).
 * Returns null when the recipient email is empty.
 */
export function buildEmailUrl(client: EmailClient, draft: EmailDraft): string | null {
  const to = draft.to.trim();
  if (!to) return null;
  const subject = (draft.subject ?? "").trim();
  const body = (draft.body ?? "").trim();

  if (client === "gmail") {
    const params = [`view=cm`, `fs=1`, `to=${encodeParam(to)}`];
    if (subject) params.push(`su=${encodeParam(subject)}`);
    if (body) params.push(`body=${encodeParam(body)}`);
    return `https://mail.google.com/mail/?${params.join("&")}`;
  }

  if (client === "outlook") {
    const params = [`to=${encodeParam(to)}`];
    if (subject) params.push(`subject=${encodeParam(subject)}`);
    if (body) params.push(`body=${encodeParam(body)}`);
    return `https://outlook.office.com/mail/deeplink/compose?${params.join("&")}`;
  }

  if (client === "yahoo") {
    const params = [`to=${encodeParam(to)}`];
    if (subject) params.push(`subject=${encodeParam(subject)}`);
    if (body) params.push(`body=${encodeParam(body)}`);
    return `https://compose.mail.yahoo.com/?${params.join("&")}`;
  }

  const params: string[] = [];
  if (subject) params.push(`subject=${encodeParam(subject)}`);
  if (body) params.push(`body=${encodeParam(body)}`);
  const query = params.length > 0 ? `?${params.join("&")}` : "";
  return `mailto:${encodeAddress(to)}${query}`;
}

export interface EmailClientStore {
  get: () => EmailClient | null;
  set: (client: EmailClient) => boolean;
  clear: () => boolean;
  subscribe: (listener: () => void) => () => void;
  notify: () => void;
}

/**
 * Reactive store for the preferred email app. Falls back to an in-memory value
 * when browser storage is blocked or full so the chooser does not re-open on every tap.
 */
export function createEmailClientStore(
  storage: Storage,
  key = EMAIL_CLIENT_STORAGE_KEY,
): EmailClientStore {
  const listeners = new Set<() => void>();
  let hasMemoryOverride = false;
  let memoryValue: EmailClient | null = null;

  function readStorage(): EmailClient | null {
    try {
      const raw = storage.getItem(key);
      return isEmailClient(raw) ? raw : null;
    } catch {
      return null;
    }
  }

  function notify() {
    for (const listener of listeners) listener();
  }

  return {
    get() {
      const stored = readStorage();
      if (stored !== null) return stored;
      return hasMemoryOverride ? memoryValue : null;
    },
    set(client: EmailClient) {
      if (!isEmailClient(client)) return false;
      memoryValue = client;
      hasMemoryOverride = true;
      let saved = false;
      try {
        storage.setItem(key, client);
        saved = true;
      } catch (error) {
        console.warn("Could not save preferred email app; keeping it for this visit only.", error);
      }
      notify();
      return saved;
    },
    clear() {
      memoryValue = null;
      hasMemoryOverride = true;
      let cleared = false;
      try {
        storage.removeItem(key);
        cleared = true;
      } catch (error) {
        console.warn("Could not clear preferred email app from storage.", error);
      }
      notify();
      return cleared;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify,
  };
}

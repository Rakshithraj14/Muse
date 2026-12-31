import type { PublicCard, Session, SyncedEvent, SyncedLead, SyncPage } from "@leadlens/shared";

export type SyncedRecord = SyncedLead | SyncedEvent;

/** The API answered with an error. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** The saved copy, sent with 409 and 410. */
    readonly current: SyncedRecord | null = null,
    readonly retryAfterMs = 0,
  ) {
    super(message);
  }
}

/** No answer, or one that did not come from the API, such as a hotel Wi-Fi sign-in page. */
export class NetworkError extends Error {}

const TIMEOUT_MS = 20_000;

export class ApiClient {
  constructor(
    private readonly baseUrl: string,
    // Called through a function, because browsers refuse a detached `fetch`.
    private readonly fetcher: typeof fetch = (...args) => fetch(...args),
  ) {}

  async signIn(credential: string): Promise<Session> {
    const session = await this.#send("POST", "/auth/google", { body: { credential } });
    if (!isSession(session)) throw new NetworkError("Not a session.");
    return session;
  }

  async list(token: string, table: string, after: string | null, limit: number): Promise<SyncPage<SyncedRecord>> {
    const query = new URLSearchParams({ limit: String(limit), ...(after && { after }) });
    const page = (await this.#send("GET", `/${table}?${query}`, { token })) as SyncPage<SyncedRecord> | null;
    if (!Array.isArray(page?.items) || !page.items.every(isRecord)) throw new NetworkError("Not a page.");
    return page;
  }

  create(token: string, table: string, body: object): Promise<SyncedRecord> {
    return this.#write("POST", `/${table}`, { token, body });
  }

  update(token: string, table: string, id: string, body: object): Promise<SyncedRecord> {
    return this.#write("PATCH", `/${table}/${id}`, { token, body });
  }

  remove(token: string, table: string, id: string, version: number): Promise<SyncedRecord> {
    return this.#write("DELETE", `/${table}/${id}?version=${version}`, { token });
  }

  /** Somebody's visiting card. Needs no account. */
  async publicCard(slug: string): Promise<PublicCard> {
    const card = (await this.#send("GET", `/public/cards/${encodeURIComponent(slug)}`, {})) as PublicCard | null;
    if (typeof card?.name !== "string" || typeof card.slug !== "string") throw new NetworkError("Not a card.");
    return card;
  }

  /** Leaves a visitor's details with the owner of a card. */
  async leaveDetails(slug: string, details: object): Promise<void> {
    await this.#send("POST", `/public/cards/${encodeURIComponent(slug)}/leads`, { body: details });
  }

  async #write(method: string, path: string, options: { token: string; body?: object }): Promise<SyncedRecord> {
    const saved = await this.#send(method, path, options);
    if (!isRecord(saved)) throw new NetworkError("Not a record.");
    return saved;
  }

  async #send(method: string, path: string, { token, body }: { token?: string; body?: object }): Promise<unknown> {
    const controller = new AbortController();
    // Stays on while the body arrives, which can stall too.
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let response: Response;
    let text: string;
    try {
      response = await this.fetcher(`${this.baseUrl}${path}`, {
        method,
        headers: {
          ...(token && { Authorization: `Bearer ${token}` }),
          ...(body && { "Content-Type": "application/json" }),
        },
        ...(body && { body: JSON.stringify(body) }),
        credentials: "omit",
        cache: "no-store",
        signal: controller.signal,
      });
      text = await response.text();
    } catch (cause) {
      throw new NetworkError("No answer.", { cause });
    } finally {
      clearTimeout(timer);
    }
    const answer = parseJson(text) as { error?: { code?: string; message?: string }; current?: unknown } | undefined;
    if (response.ok) {
      if (answer === undefined) throw new NetworkError("Not an answer of the API.");
      return answer;
    }
    throw new ApiError(
      response.status,
      answer?.error?.code ?? "unknown",
      answer?.error?.message ?? `The server answered ${response.status}.`,
      isRecord(answer?.current) ? answer.current : null,
      (Number(response.headers.get("Retry-After")) || 0) * 1000,
    );
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is SyncedRecord {
  const record = value as SyncedRecord | null | undefined;
  return typeof record?.id === "string" && Number.isInteger(record.version);
}

export function isSession(value: unknown): value is Session {
  const session = value as Session | null | undefined;
  return (
    typeof session?.token === "string" &&
    !Number.isNaN(Date.parse(session.expiresAt)) &&
    typeof session.user?.id === "string" &&
    typeof session.user.email === "string"
  );
}

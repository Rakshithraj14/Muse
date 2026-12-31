import worker from "../src/index";
import { createSession } from "../src/auth/session";
import { saveUser } from "../src/auth/users";
import type { Env } from "../src/router";
import { FakeD1 } from "./fake-d1";
import { FakeR2 } from "./fake-r2";

export const CLIENT_ID = "test-client.apps.googleusercontent.com";
export const WEB = "https://app.example.com";

export interface Reply {
  status: number;
  body: any;
  headers: Headers;
}

export type Send = (method: string, path: string, body?: unknown) => Promise<Reply>;

export function createApi() {
  const db = new FakeD1();
  const r2 = new FakeR2();
  const env: Env = {
    DB: db.binding,
    PHOTOS: r2.binding,
    GOOGLE_CLIENT_ID: CLIENT_ID,
    SESSION_SECRET: "test-secret-that-is-long-enough-123",
    ALLOWED_ORIGINS: `http://localhost:5173, ${WEB}`,
  };

  async function send(
    method: string,
    path: string,
    { body, headers }: { body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<Reply> {
    const request = new Request(`https://api.example.com${path}`, {
      method,
      headers,
      body:
        body === undefined
          ? undefined
          : typeof body === "string" || body instanceof Uint8Array || body instanceof ArrayBuffer
            ? (body as BodyInit)
            : JSON.stringify(body),
    });
    const response = await worker.fetch(request as never, env);
    const contentType = response.headers.get("Content-Type") ?? "";
    if (contentType.includes("application/json")) {
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null, headers: response.headers };
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    return { status: response.status, body: bytes, headers: response.headers };
  }

  /** A signed-in user with their own session. */
  async function signIn(sub: string): Promise<{ id: string; send: Send; sendRaw: (method: string, path: string, body?: BodyInit, headers?: Record<string, string>) => Promise<Reply> }> {
    const profile = { sub, email: `${sub}@example.com`, name: sub, avatarUrl: null };
    const user = await saveUser(env.DB, profile);
    const { token } = await createSession(user.id, env);
    const headers = { Authorization: `Bearer ${token}` };
    return {
      id: user.id,
      send: (method, path, body) => send(method, path, { body, headers }),
      sendRaw: (method, path, body, extraHeaders) =>
        send(method, path, { body, headers: { ...headers, ...extraHeaders } }),
    };
  }

  return { db, r2, env, send, signIn };
}

/** A valid id that ends in the given digits. */
export function idOf(suffix: number | string): string {
  return String(suffix).padStart(32, "0");
}

export function leadInput(id: string, changes: Record<string, unknown> = {}) {
  return {
    id,
    name: "Asha Rao",
    phone: "+91 98450 12345",
    email: "asha@example.com",
    company: "Rao Textiles",
    website: "",
    notes: "",
    status: "follow-up",
    eventId: null,
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    ...changes,
  };
}

export function eventInput(id: string, changes: Record<string, unknown> = {}) {
  return {
    id,
    name: "Textile Expo",
    date: "2026-12-31",
    location: "Surat",
    createdAt: "2026-12-01T08:00:00.000Z",
    updatedAt: "2026-12-01T08:00:00.000Z",
    ...changes,
  };
}

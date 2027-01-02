import http from "node:http";
import type { AddressInfo } from "node:net";
import { GMAIL_READONLY_SCOPE, GMAIL_SEND_SCOPE } from "@leadlens/shared/mail";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { decryptRefreshToken, encryptRefreshToken } from "../src/mail/crypto";
import { buildRawMimeMessage, setGmailTransport } from "../src/mail/gmail-oauth";
import { processMailQueue } from "../src/mail/queue";
import { isWithinScheduleWindow, localDayKey, nextScheduledAt } from "../src/mail/scheduler";
import { createApi, eventInput, idOf, leadInput } from "./helpers";

type Api = ReturnType<typeof createApi>;
type Person = Awaited<ReturnType<Api["signIn"]>>;

const GMAIL_KEY = "gmail-token-encryption-key-with-plenty-of-length-12345";
const REDIRECT_URI = "https://app.example.com/";
const NOW = new Date("2027-01-04T09:45:00.000Z"); // Monday 09:45 UTC / 15:15 IST

let api: Api;
let asha: Person;

function sqlRun(sql: string, ...values: Array<string | number | null>) {
  return api.db.sqlite.prepare(sql).run(...values);
}

function sqlAll<T = Record<string, unknown>>(sql: string, ...values: Array<string | number>): T[] {
  return api.db.sqlite.prepare(sql).all(...values) as T[];
}

function upgradeToPro(userId: string) {
  sqlRun("UPDATE users SET plan = 'pro' WHERE id = ?", userId);
}

async function seedLead(
  person: Person,
  id: string,
  overrides: Record<string, unknown> = {},
) {
  const hasRating = "scoreRating" in overrides && overrides.scoreRating !== null;
  const scoreDefaults = hasRating
    ? {
        scorePoints: overrides.scorePoints ?? 75,
        scoreWhy: overrides.scoreWhy ?? "Matches ideal customer profile",
        scorePitch: overrides.scorePitch ?? "Share a short pilot overview.",
      }
    : {};
  const res = await person.send("POST", "/leads", leadInput(id, { ...scoreDefaults, ...overrides }));
  expect(res.status).toBe(201);
}

async function connectViaOAuth(
  person: Person,
  options: { scope?: string; email?: string; refreshToken?: string } = {},
) {
  const scope = options.scope ?? `${GMAIL_SEND_SCOPE} openid email`;
  const email = options.email ?? "asha.gmail@example.com";
  const refreshToken = options.refreshToken ?? "1//refresh-token-secret-xyz";

  setGmailTransport({
    fetcher: async (url) => {
      const target = String(url);
      if (target.includes("/token")) {
        return Response.json({
          access_token: "ya29.access-token-1",
          refresh_token: refreshToken,
          scope,
          id_token: `hdr.${btoa(JSON.stringify({ email }))}.sig`,
        });
      }
      if (target.includes("/userinfo")) {
        return Response.json({ email });
      }
      return Response.json({ id: "gmail-msg-1", threadId: "thread-1" });
    },
  });

  const start = await person.send(
    "GET",
    `/mail/oauth/url?redirectUri=${encodeURIComponent(REDIRECT_URI)}`,
  );
  expect(start.status).toBe(200);
  expect(start.body.url).toContain("access_type=offline");
  expect(start.body.url).toContain("prompt=consent");
  expect(start.body.url).toContain(encodeURIComponent(GMAIL_SEND_SCOPE));

  const finish = await person.send("POST", "/mail/oauth/callback", {
    code: "4/oauth-auth-code-123",
    redirectUri: REDIRECT_URI,
    state: start.body.state,
  });
  expect(finish.status).toBe(200);
  expect(finish.body.connection.status).toBe("connected");
  expect(finish.body.connection.email).toBe(email);
  return { state: start.body.state, email, refreshToken };
}

async function confirmAndEnable(
  person: Person,
  overrides: Record<string, unknown> = {},
) {
  const confirmed = await person.send("POST", "/mail/preview/confirm");
  expect(confirmed.status).toBe(200);
  const saved = await person.send("PUT", "/mail/settings", {
    enabled: true,
    daysOfWeek: [1, 2, 3, 4, 5],
    sendTime: "09:30",
    timezone: "UTC",
    dailyCap: 30,
    ratings: ["hot", "warm", "cold"],
    unsubscribeText: "Reply unsubscribe or use the link below to opt out.",
    links: {
      website: "https://raotextiles.example",
      whatsapp: "https://wa.me/919845012345",
      calendly: "https://calendly.com/asha/15min",
    },
    ...overrides,
  });
  expect(saved.status).toBe(200);
  return saved.body.settings;
}

beforeEach(async () => {
  // Mail is queued by this clock and sent at NOW, so it must not be later than NOW.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW.getTime() - 60 * 60 * 1000));
  api = createApi();
  api.env.GOOGLE_CLIENT_SECRET = "google-client-secret-test";
  api.env.GMAIL_TOKEN_KEY = GMAIL_KEY;
  api.env.API_PUBLIC_URL = "https://api.example.com";
  asha = await api.signIn("asha");
  upgradeToPro(asha.id);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  setGmailTransport(null);
  vi.useRealTimers();
});

describe("Gmail token encryption at rest", () => {
  it("encrypts with random IVs and refuses tampered data or wrong key", async () => {
    const first = await encryptRefreshToken(api.env, "1//secret-refresh", asha.id);
    const second = await encryptRefreshToken(api.env, "1//secret-refresh", asha.id);
    expect(first).not.toBe(second);
    expect(first.startsWith("v2:")).toBe(true);
    expect(first).not.toContain("secret-refresh");
    expect(await decryptRefreshToken(api.env, first, asha.id)).toBe("1//secret-refresh");

    const parts = first.split(":");
    const tampered = `${parts[0]}:${parts[1]}:AAAA${parts[2]!.slice(4)}`;
    await expect(decryptRefreshToken(api.env, tampered, asha.id)).rejects.toThrow();

    const wrongEnv = { ...api.env, GMAIL_TOKEN_KEY: "different-key-with-plenty-of-length-987654321" };
    await expect(decryptRefreshToken(wrongEnv, first, asha.id)).rejects.toThrow();

    const missingEnv = { ...api.env, GMAIL_TOKEN_KEY: "short" };
    await expect(encryptRefreshToken(missingEnv, "1//secret", asha.id)).rejects.toThrow();
  });
});

describe("Gmail tokens belong to one user", () => {
  it("refuses a token row that was copied from another user, and sends nothing with it", async () => {
    await connectViaOAuth(asha, { refreshToken: "1//asha-token" });
    const ravi = await api.signIn("ravi");
    upgradeToPro(ravi.id);
    await connectViaOAuth(ravi, { refreshToken: "1//ravi-token", email: "ravi@example.com" });
    await confirmAndEnable(ravi);
    await seedLead(ravi, idOf(80), { email: "lead80@example.com", scoreRating: "hot" });
    await ravi.send("POST", "/mail/queue", { leadIds: [idOf(80)], sendNow: true });
    sqlRun(
      `UPDATE gmail_connections SET encrypted_refresh_token =
         (SELECT encrypted_refresh_token FROM gmail_connections WHERE user_id = ?) WHERE user_id = ?`,
      asha.id,
      ravi.id,
    );

    const bodies: string[] = [];
    setGmailTransport({
      fetcher: async (_url, init) => {
        bodies.push(String(init?.body));
        return Response.json({ access_token: "ya29.ok", id: "m-1", threadId: "t-1" });
      },
    });
    const summary = await processMailQueue(api.env, { now: NOW });
    expect(bodies).toEqual([]);
    expect(summary).toMatchObject({ sent: 0, tokenRevoked: 1 });
    expect((await ravi.send("GET", "/mail/overview")).body.connection.needsReconnect).toBe(true);
  });

  it("still reads a token saved before tokens were bound to their user, and binds it on first use", async () => {
    await connectViaOAuth(asha);
    await confirmAndEnable(asha);
    // As the API wrote it before: AES-GCM without additional data.
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(GMAIL_KEY));
    const key = await crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt"]);
    const iv = new Uint8Array(12).fill(7);
    const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode("1//old-token"));
    const old = `v1:${btoa(String.fromCharCode(...iv))}:${btoa(String.fromCharCode(...new Uint8Array(sealed)))}`;
    sqlRun("UPDATE gmail_connections SET encrypted_refresh_token = ? WHERE user_id = ?", old, asha.id);

    const used: string[] = [];
    setGmailTransport({
      fetcher: async (_url, init) => {
        used.push(new URLSearchParams(String(init?.body)).get("refresh_token") ?? "");
        return Response.json({ access_token: "ya29.ok" });
      },
    });
    // The database fails just as the token is saved again: Gmail stays connected with the old one.
    api.db.before("UPDATE gmail_connections SET encrypted_refresh_token", () => {
      throw new Error("D1_ERROR: network connection lost");
    });
    expect(await processMailQueue(api.env, { now: NOW })).toMatchObject({ tokenRevoked: 0 });
    expect(sqlAll("SELECT status, encrypted_refresh_token AS token FROM gmail_connections")).toEqual([
      { status: "connected", token: old },
    ]);

    await processMailQueue(api.env, { now: NOW });
    expect(used).toEqual(["1//old-token", "1//old-token"]);
    const [row] = sqlAll<{ encrypted_refresh_token: string }>("SELECT encrypted_refresh_token FROM gmail_connections");
    expect(row!.encrypted_refresh_token).toMatch(/^v2:/);
    expect(await decryptRefreshToken(api.env, row!.encrypted_refresh_token, asha.id)).toBe("1//old-token");
    await expect(decryptRefreshToken(api.env, row!.encrypted_refresh_token, "somebody-else")).rejects.toThrow();
  });
});

describe("OAuth code flow", () => {
  it("stores encrypted refresh token, consumes state once, and never exposes token", async () => {
    const { state, refreshToken } = await connectViaOAuth(asha);

    // Token stored in D1 must be encrypted ciphertext, never plaintext.
    const [row] = sqlAll<{ encrypted_refresh_token: string }>(
      "SELECT encrypted_refresh_token FROM gmail_connections WHERE user_id = ?",
      asha.id,
    );
    expect(row!.encrypted_refresh_token).toMatch(/^v2:/);
    expect(row!.encrypted_refresh_token).not.toContain(refreshToken);
    expect(await decryptRefreshToken(api.env, row!.encrypted_refresh_token, asha.id)).toBe(refreshToken);

    // Overview never includes refresh token or ciphertext.
    const overview = await asha.send("GET", "/mail/overview");
    expect(overview.status).toBe(200);
    const serialized = JSON.stringify(overview.body);
    expect(serialized).not.toContain(refreshToken);
    expect(serialized).not.toContain(row!.encrypted_refresh_token);
    expect(overview.body.connection.replyDetectionSupported).toBe(false);

    // Replaying the same OAuth state fails cleanly.
    const replay = await asha.send("POST", "/mail/oauth/callback", {
      code: "4/other-code",
      redirectUri: REDIRECT_URI,
      state,
    });
    expect(replay.status).toBe(400);
    expect(replay.body.error.code).toBe("invalid_oauth_state");

    // Omitting state altogether is rejected (prevents OAuth CSRF).
    const missingState = await asha.send("POST", "/mail/oauth/callback", {
      code: "4/other-code",
      redirectUri: REDIRECT_URI,
    });
    expect(missingState.status).toBe(400);

    // Disallowed redirectUri origin is rejected on both start and callback.
    const badStart = await asha.send(
      "GET",
      `/mail/oauth/url?redirectUri=${encodeURIComponent("https://evil.example.com/")}`,
    );
    expect(badStart.status).toBe(400);
    expect(badStart.body.error.code).toBe("invalid_redirect_uri");
    const badCallback = await asha.send("POST", "/mail/oauth/callback", {
      code: "4/other-code",
      redirectUri: "https://evil.example.com/",
      state: "abcdefghij",
    });
    expect(badCallback.status).toBe(400);
    expect(badCallback.body.error.code).toBe("invalid_redirect_uri");
  });

  it("strips angle brackets from List-Unsubscribe MIME headers", () => {
    const raw = buildRawMimeMessage({
      from: "asha@example.com",
      to: "lead@example.com",
      subject: "Hello",
      body: "Body",
      unsubscribeUrl: "https://api.example.com/unsub/abc>evil",
      unsubscribeMailto: "asha@example.com>evil",
    });
    const decoded = atob(raw.replace(/-/g, "+").replace(/_/g, "/"));
    expect(decoded).toContain("List-Unsubscribe: <https://api.example.com/unsub/abcevil>, <mailto:asha@example.comevil?subject=unsubscribe>");
  });

  it("handles enqueueing more than 100 lead IDs without hitting D1 bind limits", async () => {
    await confirmAndEnable(asha);
    await seedLead(asha, idOf(500), { email: "batch@example.com", scoreRating: "hot" });
    const ids = Array.from({ length: 120 }, (_, i) => idOf(500 + i));
    const res = await asha.send("POST", "/mail/queue", { leadIds: ids, sendNow: true });
    expect(res.status).toBe(201);
    expect(res.body.queued).toHaveLength(1);
  });

  it("skips scheduled sends when a user's plan lapsed back to free", async () => {
    await connectViaOAuth(asha);
    await confirmAndEnable(asha);
    await seedLead(asha, idOf(501), { email: "lapsed@example.com", scoreRating: "hot" });
    await asha.send("POST", "/mail/queue", { leadIds: [idOf(501)], sendNow: true });

    sqlRun("UPDATE users SET plan = 'free' WHERE id = ?", asha.id);
    let sendCalled = false;
    setGmailTransport({
      fetcher: async () => {
        sendCalled = true;
        return Response.json({ id: "should-not-send" });
      },
    });
    const summary = await processMailQueue(api.env, { now: NOW });
    expect(summary.sent).toBe(0);
    expect(sendCalled).toBe(false);
  });

  it("rejects missing gmail.send scope and missing refresh_token clearly", async () => {
    const start = await asha.send(
      "GET",
      `/mail/oauth/url?redirectUri=${encodeURIComponent(REDIRECT_URI)}`,
    );
    setGmailTransport({
      fetcher: async () =>
        Response.json({
          access_token: "ya29.tok",
          refresh_token: "1//ref",
          scope: "openid email",
          id_token: `h.${btoa(JSON.stringify({ email: "a@b.com" }))}.s`,
        }),
    });
    const noScope = await asha.send("POST", "/mail/oauth/callback", {
      code: "code-1",
      redirectUri: REDIRECT_URI,
      state: start.body.state,
    });
    expect(noScope.status).toBe(422);
    expect(noScope.body.error.code).toBe("missing_scope");

    const start2 = await asha.send(
      "GET",
      `/mail/oauth/url?redirectUri=${encodeURIComponent(REDIRECT_URI)}`,
    );
    setGmailTransport({
      fetcher: async () =>
        Response.json({
          access_token: "ya29.tok",
          scope: `${GMAIL_SEND_SCOPE} openid email`,
          id_token: `h.${btoa(JSON.stringify({ email: "a@b.com" }))}.s`,
        }),
    });
    const noRefresh = await asha.send("POST", "/mail/oauth/callback", {
      code: "code-2",
      redirectUri: REDIRECT_URI,
      state: start2.body.state,
    });
    expect(noRefresh.status).toBe(422);
    expect(noRefresh.body.error.code).toBe("missing_refresh_token");
  });

  it("disconnects cleanly, disables schedule, and handles missing server config", async () => {
    await connectViaOAuth(asha);
    await confirmAndEnable(asha);
    let revoked = false;
    setGmailTransport({
      fetcher: async (url) => {
        if (String(url).includes("/revoke")) revoked = true;
        return Response.json({});
      },
    });
    const del = await asha.send("DELETE", "/mail/connection");
    expect(del.status).toBe(200);
    expect(revoked).toBe(true);
    const overview = await asha.send("GET", "/mail/overview");
    expect(overview.body.connection.status).toBe("disconnected");
    expect(overview.body.settings.enabled).toBe(false);

    delete api.env.GMAIL_TOKEN_KEY;
    const unconfigured = await asha.send(
      "GET",
      `/mail/oauth/url?redirectUri=${encodeURIComponent(REDIRECT_URI)}`,
    );
    expect(unconfigured.status).toBe(503);
    expect(unconfigured.body.error.code).toBe("gmail_not_configured");
  });
});

describe("Schedule helpers, templates, preview gate, and unsubscribe", () => {
  it("evaluates schedule window and local day across timezones", () => {
    const settings = {
      enabled: true,
      daysOfWeek: [1, 2, 3, 4, 5],
      sendTime: "09:30",
      timezone: "Asia/Kolkata",
      dailyCap: 10,
      ratings: ["hot" as const],
      previewConfirmedAt: "2027-01-01T00:00:00.000Z",
      unsubscribeText: "Unsubscribe anytime.",
      links: { website: "", whatsapp: "", calendly: "" },
    };
    // Monday 03:30 UTC == Monday 09:00 IST (before 09:30)
    expect(isWithinScheduleWindow(settings, new Date("2027-01-04T03:30:00.000Z"))).toBe(false);
    // Monday 04:00 UTC == Monday 09:30 IST (at sendTime)
    expect(isWithinScheduleWindow(settings, new Date("2027-01-04T04:00:00.000Z"))).toBe(true);
    // Saturday 06:00 UTC == Saturday 11:30 IST (disallowed day)
    expect(isWithinScheduleWindow(settings, new Date("2027-01-09T06:00:00.000Z"))).toBe(false);
    // Late UTC day rolls into next IST day
    expect(localDayKey("Asia/Kolkata", new Date("2027-01-04T19:30:00.000Z"))).toBe("2027-01-05");
    expect(localDayKey("UTC", new Date("2027-01-04T19:30:00.000Z"))).toBe("2027-01-04");
    const next = nextScheduledAt(settings, new Date("2027-01-09T06:00:00.000Z"));
    expect(next).toBe("2027-01-11T04:00:00.000Z"); // Monday 09:30 IST
  });

  it("blocks enabling or enqueueing before preview confirmation, renders links and Outlook mailto fallback", async () => {
    const blocked = await asha.send("PUT", "/mail/settings", {
      enabled: true,
      daysOfWeek: [1, 2, 3, 4, 5],
      sendTime: "09:30",
      timezone: "UTC",
      dailyCap: 25,
      ratings: ["hot", "warm", "cold"],
      unsubscribeText: "Reply unsubscribe anytime to opt out.",
      links: {
        website: "https://raotextiles.example",
        whatsapp: "https://wa.me/919845012345",
        calendly: "https://calendly.com/asha/15min",
      },
    });
    expect(blocked.status).toBe(422);
    expect(blocked.body.error.code).toBe("preview_required");

    await seedLead(asha, idOf(1), {
      name: "Meera Nair",
      email: "meera@northline.example",
      company: "Northline",
      scoreRating: "cold",
      scorePoints: 35,
      scorePitch: "Quick check-in",
    });

    const enqueueBlocked = await asha.send("POST", "/mail/queue", { leadIds: [idOf(1)] });
    expect(enqueueBlocked.status).toBe(422);

    await confirmAndEnable(asha);

    // Cold preview includes website + WhatsApp + Calendly + unsubscribe + mailto + Outlook links.
    const coldPreview = await asha.send("POST", "/mail/preview", { leadId: idOf(1), rating: "cold" });
    expect(coldPreview.status).toBe(200);
    expect(coldPreview.body.body).toContain("https://raotextiles.example");
    expect(coldPreview.body.body).toContain("https://wa.me/919845012345");
    expect(coldPreview.body.body).toContain("https://calendly.com/asha/15min");
    expect(coldPreview.body.body).toContain("unsubscribe");
    expect(coldPreview.body.mailtoUrl).toMatch(/^mailto:meera@northline\.example\?/);
    expect(coldPreview.body.outlookUrl).toMatch(/^https:\/\/outlook\.office\.com\/mail\/deeplink\/compose\?/);

    // Hot preview has strong meeting ask
    const hotPreview = await asha.send("POST", "/mail/preview", { leadId: idOf(1), rating: "hot" });
    expect(hotPreview.body.body).toContain("15 minutes");

    // Warm preview is personalised
    const warmPreview = await asha.send("POST", "/mail/preview", { leadId: idOf(1), rating: "warm" });
    expect(warmPreview.body.body).toContain("Northline");
  });

  it("handles missing email/rating cleanly, prevents duplicate enqueue, and enforces suppression & unsubscribe", async () => {
    await confirmAndEnable(asha);
    await seedLead(asha, idOf(1), { email: "", scoreRating: "hot" });
    await seedLead(asha, idOf(2), { email: "norating@example.com", scoreRating: null });
    await seedLead(asha, idOf(3), { email: "good@example.com", scoreRating: "warm" });

    // Parallel enqueue for same lead only creates 1 queue row.
    const [r1, r2] = await Promise.all([
      asha.send("POST", "/mail/queue", { leadIds: [idOf(1), idOf(2), idOf(3)], sendNow: true }),
      asha.send("POST", "/mail/queue", { leadIds: [idOf(3)], sendNow: true }),
    ]);
    const totalQueued = r1.body.queued.length + r2.body.queued.length;
    expect(totalQueued).toBe(1);
    expect(r1.body.skipped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ leadId: idOf(1), reason: expect.stringContaining("email") }),
        expect.objectContaining({ leadId: idOf(2), reason: expect.stringContaining("not rated") }),
      ]),
    );

    // Public unsubscribe link suppresses the email and stops the queued item.
    const [tokenRow] = sqlAll<{ unsubscribe_token: string }>(
      "SELECT unsubscribe_token FROM mail_queue WHERE user_id = ? AND lead_id = ?",
      asha.id,
      idOf(3),
    );
    const unsubRes = await api.send("POST", `/mail/unsubscribe/${tokenRow!.unsubscribe_token}`, {
      headers: { Accept: "text/html,application/xhtml+xml" },
    });
    expect(unsubRes.status).toBe(200);
    const html = new TextDecoder().decode(unsubRes.body as Uint8Array);
    expect(html).toContain("You are unsubscribed");
    expect(html).toContain("good@example.com");

    const overview = await asha.send("GET", "/mail/overview");
    expect(overview.body.queue[0].status).toBe("suppressed");
    expect(overview.body.suppressionList).toEqual([
      expect.objectContaining({ email: "good@example.com", reason: "unsubscribe" }),
    ]);

    // Enqueueing a suppressed email later is skipped.
    const reEnqueue = await asha.send("POST", "/mail/queue", { leadIds: [idOf(3)], sendNow: true });
    expect(reEnqueue.body.queued).toHaveLength(0);
    expect(reEnqueue.body.skipped[0].reason).toContain("suppression");
  });

  describe("the unsubscribe link", () => {
    const BROWSER = { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" };
    const htmlOf = ({ body }: { body: unknown }) => new TextDecoder().decode(body as Uint8Array);
    const statuses = () => sqlAll<{ status: string }>("SELECT status FROM mail_queue").map(({ status }) => status);
    const suppressed = () => sqlAll<{ email: string; reason: string }>("SELECT email, reason FROM mail_suppression_list");
    let link: string;

    beforeEach(async () => {
      await confirmAndEnable(asha);
      await seedLead(asha, idOf(1), { email: "good@example.com", scoreRating: "warm" });
      await asha.send("POST", "/mail/queue", { leadIds: [idOf(1)], sendNow: true });
      const [row] = sqlAll<{ unsubscribe_token: string }>("SELECT unsubscribe_token FROM mail_queue");
      link = `/mail/unsubscribe/${row!.unsubscribe_token}`;
    });

    it("only asks when it is opened, however often", async () => {
      const replies = await Promise.all(Array.from({ length: 3 }, () => api.send("GET", link, { headers: BROWSER })));
      for (const reply of replies) {
        expect(reply.status).toBe(200);
        const html = htmlOf(reply);
        expect(html).toContain("good@example.com");
        expect(html).toMatch(/<form method="post"><button type="submit">/);
        expect(html).not.toContain("You are unsubscribed");
        // The policy of every other answer forbids forms, which would leave the button dead.
        expect(reply.headers.get("Content-Security-Policy")).toContain("form-action 'self'");
      }
      expect(statuses()).toEqual(["pending"]);
      expect(suppressed()).toEqual([]);
    });

    it("unsubscribes with the button, also when it is pressed twice at once", async () => {
      const press = () =>
        api.send("POST", link, {
          body: "",
          headers: { ...BROWSER, "Content-Type": "application/x-www-form-urlencoded", Origin: "null" },
        });
      for (const reply of await Promise.all([press(), press()])) {
        expect(reply.status).toBe(200);
        expect(htmlOf(reply)).toContain("You are unsubscribed");
        expect(htmlOf(reply)).not.toContain("<form");
        expect(reply.headers.get("Content-Security-Policy")).toContain("form-action 'none'");
      }
      expect(statuses()).toEqual(["suppressed"]);
      expect(suppressed()).toEqual([{ email: "good@example.com", reason: "unsubscribe" }]);
    });

    it.each([undefined, "*/*"])("unsubscribes with one RFC 8058 request (Accept: %s)", async (accept) => {
      const reply = await api.send("POST", link, {
        body: "List-Unsubscribe=One-Click",
        headers: { "Content-Type": "application/x-www-form-urlencoded", ...(accept && { Accept: accept }) },
      });
      expect(reply).toMatchObject({ status: 200, body: { unsubscribed: true, email: "good@example.com" } });
      expect(statuses()).toEqual(["suppressed"]);
      expect(suppressed()).toHaveLength(1);
    });

    it("says when it is not known, and changes nothing", async () => {
      const opened = await api.send("GET", "/mail/unsubscribe/nope", { headers: BROWSER });
      expect(htmlOf(opened)).toContain("Link not found");
      expect(htmlOf(opened)).not.toContain("<form");
      const pressed = await api.send("POST", "/mail/unsubscribe/nope", { headers: BROWSER });
      expect(pressed.status).toBe(404);
      expect(htmlOf(pressed)).toContain("Link not found");
      expect(await api.send("POST", "/mail/unsubscribe/nope")).toMatchObject({
        status: 404,
        body: { error: { code: "not_found" } },
      });
      for (const method of ["GET", "POST"]) {
        expect((await api.send(method, `/mail/unsubscribe/${"x".repeat(121)}`)).status).toBe(400);
      }
      expect(statuses()).toEqual(["pending"]);
    });

    it("does not claim success while the database is down, and works afterwards", async () => {
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      api.db.outage = new Error("D1_ERROR: Network connection lost.");
      expect((await api.send("GET", link)).status).toBe(503);
      expect((await api.send("POST", link, { headers: BROWSER })).status).toBe(503);
      api.db.outage = null;
      expect(suppressed()).toEqual([]);
      expect((await api.send("POST", link, { headers: BROWSER })).status).toBe(200);
      expect(suppressed()).toHaveLength(1);
      consoleError.mockRestore();
    });

    it("escapes the address", async () => {
      api.db.sqlite.prepare("UPDATE mail_queue SET to_email = ?").run("<img/src=x>@example.com");
      const html = htmlOf(await api.send("GET", link));
      expect(html).not.toContain("<img");
      expect(html).toContain("&lt;img");
    });
  });

  it("enforces free-tier plan gating on queue/send while keeping settings readable", async () => {
    const free = await api.signIn("freeuser");
    expect((await free.send("GET", "/mail/overview")).status).toBe(200);
    expect((await free.send("POST", "/mail/preview/confirm")).status).toBe(200);
    expect((await free.send("POST", "/mail/queue", { rating: "hot" })).status).toBe(402);
    expect((await free.send("POST", "/mail/queue/process")).status).toBe(402);
  });
});

describe("Queue failure paths and cron handler", () => {
  it("handles token revoked: flags reconnect, preserves item without burning attempts, and recovers on reconnect", async () => {
    await connectViaOAuth(asha);
    await confirmAndEnable(asha);
    await seedLead(asha, idOf(10), { email: "lead10@example.com", scoreRating: "hot" });
    const enq = await asha.send("POST", "/mail/queue", { leadIds: [idOf(10)], sendNow: true });
    expect(enq.body.queued).toHaveLength(1);

    setGmailTransport({
      fetcher: async (url) => {
        if (String(url).includes("/token")) {
          return Response.json(
            { error: "invalid_grant", error_description: "Token has been expired or revoked." },
            { status: 400 },
          );
        }
        throw new Error("Should not call send after revoked token");
      },
    });

    const summary = await processMailQueue(api.env, { now: NOW });
    expect(summary.tokenRevoked).toBe(1);
    expect(summary.sent).toBe(0);

    const overview = await asha.send("GET", "/mail/overview");
    expect(overview.body.connection.status).toBe("revoked");
    expect(overview.body.connection.needsReconnect).toBe(true);
    expect(overview.body.queue[0].status).toBe("pending");

    // Now test 401 token revoked during send call itself.
    await connectViaOAuth(asha);
    setGmailTransport({
      fetcher: async (url) => {
        if (String(url).includes("/token")) return Response.json({ access_token: "ya29.fresh" });
        return Response.json({ error: { message: "Invalid Credentials" } }, { status: 401 });
      },
    });
    const sendRevoked = await processMailQueue(api.env, { now: NOW });
    expect(sendRevoked.tokenRevoked).toBe(1);
    expect(sendRevoked.retried).toBe(1);
    const after401 = await asha.send("GET", "/mail/overview");
    expect(after401.body.connection.status).toBe("revoked");
    expect(after401.body.queue[0].attempts).toBe(0); // attempt counter preserved!
    expect(after401.body.queue[0].status).toBe("retry");

    // Reconnect and verify recovery sends cleanly.
    await connectViaOAuth(asha);
    const sentPayloads: string[] = [];
    setGmailTransport({
      fetcher: async (url, init) => {
        if (String(url).includes("/token")) return Response.json({ access_token: "ya29.ok" });
        sentPayloads.push(String(init?.body ?? ""));
        return Response.json({ id: "gmail-recovered-1", threadId: "thr-recovered-1" });
      },
    });
    const recovered = await processMailQueue(api.env, { now: NOW });
    expect(recovered.sent).toBe(1);
    expect(sentPayloads).toHaveLength(1);
  });

  it("handles Gmail quota exceeded (429): backs off 60m, halts user batch, keeps connection active", async () => {
    await connectViaOAuth(asha);
    await confirmAndEnable(asha);
    await seedLead(asha, idOf(11), { email: "q1@example.com", scoreRating: "hot" });
    await seedLead(asha, idOf(12), { email: "q2@example.com", scoreRating: "hot" });
    await asha.send("POST", "/mail/queue", { leadIds: [idOf(11), idOf(12)], sendNow: true });

    let sendCalls = 0;
    setGmailTransport({
      fetcher: async (url) => {
        if (String(url).includes("/token")) return Response.json({ access_token: "ya29.ok" });
        sendCalls++;
        return Response.json(
          { error: { message: "User-rate limit exceeded.", errors: [{ reason: "userRateLimitExceeded" }] } },
          { status: 429 },
        );
      },
    });

    const summary = await processMailQueue(api.env, { now: NOW });
    expect(summary.quotaHit).toBe(1);
    expect(summary.retried).toBe(1);
    expect(sendCalls).toBe(1); // Halted rest of batch immediately!

    const overview = await asha.send("GET", "/mail/overview");
    expect(overview.body.connection.status).toBe("connected");
    const retried = overview.body.queue.find((q: { toEmail: string }) => q.toEmail === "q1@example.com");
    expect(retried.status).toBe("retry");
    expect(retried.lastErrorCode).toBe("quota_exceeded");
    expect(Date.parse(retried.nextAttemptAt) - NOW.getTime()).toBe(60 * 60 * 1000);
  });

  it("handles bounces (550 / invalid recipient): marks failed and auto-suppresses email and siblings", async () => {
    await connectViaOAuth(asha);
    await confirmAndEnable(asha);
    await seedLead(asha, idOf(20), { email: "bounce@invalid.example", scoreRating: "warm" });
    await seedLead(asha, idOf(21), { email: "bounce@invalid.example", scoreRating: "hot" });
    await seedLead(asha, idOf(22), { email: "valid@example.com", scoreRating: "hot" });
    await asha.send("POST", "/mail/queue", { leadIds: [idOf(20), idOf(21), idOf(22)], sendNow: true });

    setGmailTransport({
      fetcher: async (url, init) => {
        if (String(url).includes("/token")) return Response.json({ access_token: "ya29.ok" });
        const raw = JSON.parse(String(init?.body)).raw as string;
        const decoded = atob(raw.replace(/-/g, "+").replace(/_/g, "/"));
        if (decoded.includes("bounce@invalid.example")) {
          return Response.json(
            { error: { message: "550 5.1.1 Address not found" } },
            { status: 400 },
          );
        }
        return Response.json({ id: "ok-msg", threadId: "ok-thr" });
      },
    });

    const summary = await processMailQueue(api.env, { now: NOW });
    expect(summary.failed).toBe(1);
    expect(summary.sent).toBe(1); // valid@example.com still sent!

    const overview = await asha.send("GET", "/mail/overview");
    expect(overview.body.suppressionList).toEqual([
      expect.objectContaining({ email: "bounce@invalid.example", reason: "bounce" }),
    ]);
    const sibling = overview.body.queue.find((q: { leadId: string }) => q.leadId === idOf(21));
    expect(sibling.status).toBe("suppressed");
  });

  it("enforces daily cap threshold even when cap is lowered below already-sent count", async () => {
    await connectViaOAuth(asha);
    await confirmAndEnable(asha, { dailyCap: 2 });
    await seedLead(asha, idOf(30), { email: "a@example.com", scoreRating: "hot" });
    await seedLead(asha, idOf(31), { email: "b@example.com", scoreRating: "hot" });
    await seedLead(asha, idOf(32), { email: "c@example.com", scoreRating: "hot" });
    await asha.send("POST", "/mail/queue", { leadIds: [idOf(30), idOf(31), idOf(32)], sendNow: true });

    let sentCount = 0;
    setGmailTransport({
      fetcher: async (url) => {
        if (String(url).includes("/token")) return Response.json({ access_token: "ya29.ok" });
        sentCount++;
        return Response.json({ id: `m-${sentCount}`, threadId: `t-${sentCount}` });
      },
    });

    const first = await processMailQueue(api.env, { now: NOW });
    expect(first.sent).toBe(2);
    expect(sentCount).toBe(2);

    // Lower cap below already-sent count (2 >= 1).
    await confirmAndEnable(asha, { dailyCap: 1 });
    const second = await processMailQueue(api.env, { now: NOW });
    expect(second.sent).toBe(0);
    expect(second.skippedDailyCap).toBe(1);
    expect(sentCount).toBe(2);
  });

  it("prevents double-send during concurrent cron runs", async () => {
    await connectViaOAuth(asha);
    await confirmAndEnable(asha);
    await seedLead(asha, idOf(40), { email: "race@example.com", scoreRating: "hot" });
    await asha.send("POST", "/mail/queue", { leadIds: [idOf(40)], sendNow: true });

    let sendCalls = 0;
    setGmailTransport({
      fetcher: async (url) => {
        if (String(url).includes("/token")) return Response.json({ access_token: "ya29.ok" });
        await new Promise((r) => setTimeout(r, 10));
        sendCalls++;
        return Response.json({ id: "single-msg", threadId: "single-thr" });
      },
    });

    const [a, b] = await Promise.all([
      processMailQueue(api.env, { now: NOW }),
      processMailQueue(api.env, { now: NOW }),
    ]);
    expect(a.sent + b.sent).toBe(1);
    expect(sendCalls).toBe(1);
  });

  describe("an email that Gmail has sent, or may have sent", () => {
    const at = (minutes: number) => ({ now: new Date(NOW.getTime() + minutes * 60 * 1000) });
    let recipients: string[];

    /** Gmail sends every email it is asked to. `answer` is what the API gets to see of that. */
    function gmail(answer: (count: number) => Response | Promise<Response>) {
      setGmailTransport({
        fetcher: async (url, init) => {
          if (String(url).includes("/token")) return Response.json({ access_token: "ya29.ok" });
          const { raw } = JSON.parse(String(init?.body));
          recipients.push(/^To: (.*)$/m.exec(atob(raw.replace(/-/g, "+").replace(/_/g, "/")))![1]!.trim());
          return answer(recipients.length);
        },
      });
    }
    const ok = (count: number) => Response.json({ id: `m-${count}`, threadId: `t-${count}` });
    const rows = () => sqlAll("SELECT status, last_error_code AS code FROM mail_queue ORDER BY status");

    beforeEach(async () => {
      recipients = [];
      await connectViaOAuth(asha);
      await confirmAndEnable(asha);
      await seedLead(asha, idOf(61), { email: "one@example.com", scoreRating: "hot" });
      await asha.send("POST", "/mail/queue", { leadIds: [idOf(61)], sendNow: true });
    });

    it("is not sent again when the database fails once, right after the send", async () => {
      gmail((count) => {
        api.db.before("UPDATE mail_queue", () => {
          throw new Error("D1_ERROR: Network connection lost.");
        });
        return ok(count);
      });
      expect(await processMailQueue(api.env, at(0))).toMatchObject({ sent: 1, retried: 0 });
      expect(rows()).toEqual([{ status: "sent", code: null }]);
      await processMailQueue(api.env, at(6));
      expect(recipients).toEqual(["one@example.com"]);
    });

    it("is left to the user when the database stays down after the send", async () => {
      gmail((count) => {
        api.db.outage = new Error("D1_ERROR: Network connection lost.");
        return ok(count);
      });
      await expect(processMailQueue(api.env, at(0))).rejects.toThrow("Network connection lost");
      api.db.outage = null;
      await processMailQueue(api.env, at(15));
      expect(rows()).toEqual([{ status: "sending", code: null }]);
      await processMailQueue(api.env, at(75));
      expect(rows()).toEqual([{ status: "failed", code: "interrupted" }]);
      expect(recipients).toEqual(["one@example.com"]);
    });

    it("is not sent by a later run that gives up on it while the send is still going", async () => {
      gmail(async (count) => {
        if (count === 1) await processMailQueue(api.env, at(75));
        return ok(count);
      });
      await processMailQueue(api.env, at(0));
      expect(recipients).toEqual(["one@example.com"]);
      expect(rows()).toEqual([{ status: "sent", code: null }]);
    });

    it.each<[string, () => Response]>([
      ["the connection is lost", () => { throw new TypeError("socket closed"); }],
      ["the request times out", () => { throw new DOMException("Aborted", "AbortError"); }],
      ["the answer cannot be read", () => new Response("{\"id\": \"m-", { status: 200 })],
      ["a gateway answers 502", () => new Response("Bad gateway", { status: 502 })],
      ["a gateway answers 504", () => new Response("Gateway timeout", { status: 504 })],
    ])("is not retried without the user when %s", async (_case, lose) => {
      await seedLead(asha, idOf(62), { email: "two@example.com", scoreRating: "hot" });
      await asha.send("POST", "/mail/queue", { leadIds: [idOf(62)], sendNow: true });
      gmail((count) => (count === 1 ? lose() : ok(count)));

      // The other email waits for the next run.
      expect(await processMailQueue(api.env, at(0))).toMatchObject({ sent: 0, retried: 0, failed: 1 });
      expect(rows()).toEqual([{ status: "failed", code: "interrupted" }, { status: "pending", code: null }]);
      expect((await processMailQueue(api.env, at(6))).sent).toBe(1);
      expect([...recipients].sort()).toEqual(["one@example.com", "two@example.com"]);

      // Queueing everybody again is not a decision about this one email, but "Retry" is.
      const again = await asha.send("POST", "/mail/queue", { sendNow: true });
      expect(again.body).toMatchObject({ queued: [], skipped: [{}, {}] });
      const [lost] = sqlAll<{ id: string }>("SELECT id FROM mail_queue WHERE status = 'failed'");
      expect((await asha.send("POST", `/mail/queue/${lost!.id}/retry`)).status).toBe(200);
      expect((await processMailQueue(api.env, at(12))).sent).toBe(1);
      expect(recipients).toHaveLength(3);
    });

    it("is not queued again with all rated leads, unless its template was changed", async () => {
      gmail(ok);
      await processMailQueue(api.env, at(0));
      const queueAll = () => asha.send("POST", "/mail/queue", { sendNow: true });
      for (const reply of await Promise.all([queueAll(), queueAll()])) {
        expect(reply.body).toMatchObject({ queued: [], skipped: [{ leadId: idOf(61), reason: "Already queued or sent" }] });
      }
      await processMailQueue(api.env, at(15));
      expect(recipients).toEqual(["one@example.com"]);

      const { templates } = (await asha.send("GET", "/mail/overview")).body;
      templates.hot.subject = "Our new catalogue";
      expect((await asha.send("PUT", "/mail/templates", templates)).status).toBe(200);
      expect((await queueAll()).body.queued).toHaveLength(1);
      await processMailQueue(api.env, at(30));
      expect(recipients).toHaveLength(2);
    });

    describe("and another lead with the same address", () => {
      const DUPLICATE = { status: "stopped", code: "duplicate" };
      const SENT = { status: "sent", code: null };
      const queue = (...leads: number[]) =>
        asha.send("POST", "/mail/queue", { leadIds: leads.map((n) => idOf(n)), sendNow: true });
      const itemOf = (lead: number) =>
        sqlAll<{ id: string }>("SELECT id FROM mail_queue WHERE lead_id = ?", idOf(lead))[0]!.id;
      const retry = (lead: number) => asha.send("POST", `/mail/queue/${itemOf(lead)}/retry`);

      beforeEach(() => seedLead(asha, idOf(63), { email: " One@Example.com ", scoreRating: "hot" }));

      /** Both copies wait in the queue, as they did before the second one was refused there. */
      async function queueBoth() {
        await seedLead(asha, idOf(64), { email: "other@example.com", scoreRating: "hot" });
        expect((await queue(64)).body.queued).toHaveLength(1);
        sqlRun("UPDATE mail_queue SET to_email = 'one@example.com' WHERE lead_id = ?", idOf(64));
      }

      it("is queued for one of them, also when both are queued at once", async () => {
        sqlRun("DELETE FROM mail_queue");
        const replies = await Promise.all([queue(61), queue(63), queue(61, 63)]);
        expect(replies.flatMap(({ body }) => body.queued)).toHaveLength(1);
        expect(replies.flatMap(({ body }) => body.skipped.map((s: { reason: string }) => s.reason))).toEqual(
          Array(3).fill("Already queued or sent"),
        );
        gmail(ok);
        await processMailQueue(api.env, at(0));
        expect((await queue(61, 63)).body.queued).toEqual([]);
        await processMailQueue(api.env, at(15));
        expect(recipients).toEqual(["one@example.com"]);
      });

      it("is not queued for the other one when it may have been sent", async () => {
        gmail(() => { throw new TypeError("socket closed"); });
        await processMailQueue(api.env, at(0));
        expect((await queue(63)).body).toMatchObject({ queued: [], skipped: [{ reason: "Already queued or sent" }] });
      });

      it("is queued for the other one when it was cancelled, and never when only the address is the same", async () => {
        expect((await asha.send("POST", `/mail/queue/${itemOf(61)}/cancel`)).status).toBe(200);
        expect((await queue(63)).body.queued).toHaveLength(1);
        // Another name makes another email, and another user's mail is not ours.
        await seedLead(asha, idOf(65), { name: "Ravi Shah", email: "one@example.com", scoreRating: "hot" });
        expect((await queue(65)).body.queued).toHaveLength(1);
        const ravi = await api.signIn("ravi");
        upgradeToPro(ravi.id);
        await confirmAndEnable(ravi);
        await seedLead(ravi, idOf(61), { email: "one@example.com", scoreRating: "hot" });
        sqlRun("UPDATE mail_queue SET body = replace(body, 'asha', 'ravi')");
        expect((await ravi.send("POST", "/mail/queue", { leadIds: [idOf(61)], sendNow: true })).body.queued).toHaveLength(1);
      });

      it("is sent once when both copies were queued already, also by runs that overlap", async () => {
        await queueBoth();
        gmail(async (count) => {
          await new Promise((r) => setTimeout(r, 10));
          return ok(count);
        });
        await Promise.all([processMailQueue(api.env, at(0)), processMailQueue(api.env, at(0))]);
        await processMailQueue(api.env, at(15));
        expect(recipients).toEqual(["one@example.com"]);
        expect(rows()).toEqual([SENT, DUPLICATE]);

        // A retry of the copy is refused and changes nothing.
        const copy = sqlAll<{ lead_id: string }>("SELECT lead_id FROM mail_queue WHERE status = 'stopped'")[0]!;
        expect(await retry(Number(copy.lead_id))).toMatchObject({ status: 409, body: { error: { code: "already_sent" } } });
        expect(rows()).toEqual([SENT, DUPLICATE]);
      });

      it("is sent for the other one when Gmail refused the first", async () => {
        await queueBoth();
        gmail((count) => (count === 1 ? Response.json({ error: { message: "Down" } }, { status: 503 }) : ok(count)));
        await processMailQueue(api.env, at(0));
        await processMailQueue(api.env, at(15));
        expect(recipients).toHaveLength(2);
        expect(rows()).toEqual([SENT, DUPLICATE]);
      });

      it("is left to the user when it may have been sent, and can be retried", async () => {
        await queueBoth();
        gmail((count) => {
          if (count === 1) throw new TypeError("socket closed");
          return ok(count);
        });
        await processMailQueue(api.env, at(0));
        await processMailQueue(api.env, at(15));
        expect(recipients).toHaveLength(1);
        expect(rows()).toEqual([{ status: "failed", code: "interrupted" }, DUPLICATE]);
        const [lost] = sqlAll<{ id: string }>("SELECT id FROM mail_queue WHERE status = 'failed'");
        expect((await asha.send("POST", `/mail/queue/${lost!.id}/retry`)).status).toBe(200);
        expect((await processMailQueue(api.env, at(30))).sent).toBe(1);
      });

      it("can be retried when both copies may have been sent, and then goes out once", async () => {
        await queueBoth();
        sqlRun("UPDATE mail_queue SET status = 'failed', last_error_code = 'interrupted'");
        gmail(ok);
        expect((await retry(61)).status).toBe(200);
        expect((await retry(64)).status).toBe(200);
        await processMailQueue(api.env, at(0));
        await processMailQueue(api.env, at(15));
        expect(recipients).toEqual(["one@example.com"]);
        expect(rows()).toEqual([SENT, DUPLICATE]);
      });
    });
  });

  describe("retrying an old email of a lead", () => {
    const retry = (id: string) => asha.send("POST", `/mail/queue/${id}/retry`);
    const ALREADY_QUEUED = { status: 409, body: { error: { code: "already_queued" } } };
    let old: string;
    let current: string;

    beforeEach(async () => {
      await confirmAndEnable(asha);
      await seedLead(asha, idOf(66), { email: "again@example.com", scoreRating: "hot" });
      const queue = async () =>
        (await asha.send("POST", "/mail/queue", { leadIds: [idOf(66)], sendNow: true })).body.queued[0].id;
      old = await queue();
      await asha.send("POST", `/mail/queue/${old}/cancel`);
      current = await queue();
    });

    it.each(["pending", "retry", "sending"])("is refused while another one of that lead is %s", async (status) => {
      sqlRun("UPDATE mail_queue SET status = ? WHERE id = ?", status, current);
      const before = sqlAll("SELECT * FROM mail_queue ORDER BY id");
      expect(await retry(old)).toMatchObject(ALREADY_QUEUED);
      expect(sqlAll("SELECT * FROM mail_queue ORDER BY id")).toEqual(before);
    });

    it("queues one of them when two are retried at once", async () => {
      await asha.send("POST", `/mail/queue/${current}/cancel`);
      const replies = await Promise.all([retry(old), retry(current)]);
      expect(replies.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(sqlAll("SELECT id FROM mail_queue WHERE status = 'pending'")).toHaveLength(1);
    });

    it("still answers 404 for an unknown email and 503 while the database is down", async () => {
      expect((await retry(idOf(999))).status).toBe(404);
      api.db.outage = new Error("D1_ERROR: Network connection lost.");
      expect((await retry(old)).status).toBe(503);
      api.db.outage = null;
      expect(await retry(old)).toMatchObject(ALREADY_QUEUED);
    });
  });

  describe("a scheduled run in which the database fails for one user", () => {
    let recipients: string[];
    let broken: string;
    const mailOf = (user: string) => sqlAll("SELECT status FROM mail_queue WHERE user_id = ? ORDER BY id", user);

    beforeEach(async () => {
      recipients = [];
      for (const [i, name] of ["asha", "ravi", "tara"].entries()) {
        const person = name === "asha" ? asha : await api.signIn(name);
        upgradeToPro(person.id);
        await connectViaOAuth(person, { email: `${name}@gmail.example` });
        await confirmAndEnable(person);
        for (const n of [1, 2]) {
          const id = idOf(700 + i * 10 + n);
          await seedLead(person, id, { email: `${name}${n}@example.com`, scoreRating: "hot" });
          await person.send("POST", "/mail/queue", { leadIds: [id], sendNow: true });
        }
      }
      // The first one that the run gets to, so that the others come after.
      broken = sqlAll<{ user_id: string }>("SELECT * FROM mail_schedule_settings WHERE enabled = 1")[0]!.user_id;
      setGmailTransport({
        fetcher: async (url, init) => {
          if (String(url).includes("/token")) return Response.json({ access_token: "ya29.ok" });
          const { raw } = JSON.parse(String(init?.body));
          recipients.push(/^To: (.*)$/m.exec(atob(raw.replace(/-/g, "+").replace(/_/g, "/")))![1]!.trim());
          return Response.json({ id: `m-${recipients.length}`, threadId: `t-${recipients.length}` });
        },
      });
    });

    function breakUpdates(status: string) {
      api.db.sqlite.exec(
        `CREATE TRIGGER broken BEFORE UPDATE ON mail_queue WHEN NEW.user_id = '${broken}' AND NEW.status = '${status}'
         BEGIN SELECT RAISE(ABORT, 'disk failure'); END`,
      );
    }

    it("mails everyone else, still fails, and mails that user once the database is back", async () => {
      breakUpdates("sending");
      await expect(processMailQueue(api.env, { now: NOW })).rejects.toThrow("disk failure");
      expect(recipients).toHaveLength(4);
      expect(mailOf(broken)).toEqual([{ status: "pending" }, { status: "pending" }]);
      const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
      expect(logged).toContain(broken);
      expect(logged).not.toMatch(/@example\.com|ya29|refresh-token/);

      api.db.sqlite.exec("DROP TRIGGER broken");
      expect(await processMailQueue(api.env, { now: NOW })).toMatchObject({ sent: 2, usersChecked: 3 });
      expect(new Set(recipients).size).toBe(6);
      expect(recipients).toHaveLength(6);
    });

    it("sends nothing more for that user when a sent email cannot be saved, and never repeats it", async () => {
      breakUpdates("sent");
      await expect(processMailQueue(api.env, { now: NOW })).rejects.toThrow("disk failure");
      expect(recipients).toHaveLength(5);
      expect(mailOf(broken).map(({ status }) => status).sort()).toEqual(["pending", "sending"]);

      api.db.sqlite.exec("DROP TRIGGER broken");
      await processMailQueue(api.env, { now: new Date(NOW.getTime() + 75 * 60 * 1000) });
      expect(mailOf(broken).map(({ status }) => status).sort()).toEqual(["failed", "sent"]);
      expect(new Set(recipients).size).toBe(6);
      expect(recipients).toHaveLength(6);
    });

    it("reports the failure to the cron trigger, with what was done for the others", async () => {
      breakUpdates("sending");
      vi.setSystemTime(NOW);
      const pending: Promise<unknown>[] = [];
      await worker.scheduled!(
        { cron: "*/15 * * * *", scheduledTime: NOW.getTime(), noRetry() {} } as ScheduledController,
        api.env,
        { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException() {} } as ExecutionContext,
      );
      const [outcome] = await Promise.allSettled(pending);
      expect(outcome!.status).toBe("rejected");
      expect(vi.mocked(console.error)).toHaveBeenCalledWith(
        "Mail run failed for 1 of 3 users:",
        expect.stringContaining('"sent":4'),
      );
    });

    it("still answers 503 to a user who started the run", async () => {
      api.db.before("UPDATE mail_queue", () => {
        throw new Error("D1_ERROR: Network connection lost.");
      });
      expect((await asha.send("POST", "/mail/queue/process")).status).toBe(503);
      expect((await asha.send("POST", "/mail/queue/process")).body.result.sent).toBe(2);
    });
  });

  it("keeps to the daily cap when runs overlap, and frees the slot of a send that failed", async () => {
    await connectViaOAuth(asha);
    await confirmAndEnable(asha, { dailyCap: 2 });
    const ids = [41, 42, 43, 44, 45].map((n) => idOf(n));
    for (const id of ids) await seedLead(asha, id, { email: `${id.slice(-2)}@example.com`, scoreRating: "hot" });
    await asha.send("POST", "/mail/queue", { leadIds: ids, sendNow: true });

    let isDown = true;
    let delivered = 0;
    setGmailTransport({
      fetcher: async (url) => {
        if (String(url).includes("/token")) return Response.json({ access_token: "ya29.ok" });
        await new Promise((r) => setTimeout(r, 10));
        if (isDown) return Response.json({ error: { message: "Backend unavailable" } }, { status: 503 });
        delivered++;
        return Response.json({ id: `m-${delivered}`, threadId: `t-${delivered}` });
      },
    });

    // Nothing was delivered, so nothing may count against the cap afterwards.
    await processMailQueue(api.env, { now: NOW });
    expect(sqlAll("SELECT id FROM mail_queue WHERE status = 'sending'")).toHaveLength(0);

    isDown = false;
    const later = new Date(NOW.getTime() + 6 * 60 * 1000);
    const runs = await Promise.all([1, 2, 3].map(() => processMailQueue(api.env, { now: later })));
    expect(delivered).toBe(2);
    expect(runs.reduce((sum, run) => sum + run.sent, 0)).toBe(2);
    expect(sqlAll("SELECT id FROM mail_queue WHERE status = 'sent' AND sent_day = '2027-01-04'")).toHaveLength(2);
    // The rest waits for the next day.
    const tomorrow = new Date(NOW.getTime() + 24 * 60 * 60 * 1000);
    expect((await processMailQueue(api.env, { now: tomorrow })).sent).toBe(2);
  });

  it("does not mail a lead that was deleted after it was queued, also when that mail is retried", async () => {
    await connectViaOAuth(asha);
    await confirmAndEnable(asha);
    await seedLead(asha, idOf(46), { email: "deleted@example.com", scoreRating: "hot" });
    await seedLead(asha, idOf(47), { email: "kept@example.com", scoreRating: "hot" });
    const queued = await asha.send("POST", "/mail/queue", { leadIds: [idOf(46), idOf(47)], sendNow: true });
    const item = queued.body.queued.find((entry: { leadId: string }) => entry.leadId === idOf(46));
    const lead = await asha.send("GET", `/leads/${idOf(46)}`);
    expect((await asha.send("DELETE", `/leads/${idOf(46)}?version=${lead.body.version}`)).status).toBe(200);

    const recipients: string[] = [];
    setGmailTransport({
      fetcher: async (url, init) => {
        if (String(url).includes("/token")) return Response.json({ access_token: "ya29.ok" });
        const { raw } = JSON.parse(String(init?.body));
        recipients.push(/^To: (.*)$/m.exec(atob(raw.replace(/-/g, "+").replace(/_/g, "/")))![1]!.trim());
        return Response.json({ id: "m-1", threadId: "t-1" });
      },
    });
    await processMailQueue(api.env, { now: NOW });
    expect(recipients).toEqual(["kept@example.com"]);
    const [row] = sqlAll("SELECT status, last_error_code FROM mail_queue WHERE lead_id = ?", idOf(46));
    expect(row).toEqual({ status: "stopped", last_error_code: "lead_deleted" });

    expect((await asha.send("POST", `/mail/queue/${item.id}/retry`)).status).toBe(200);
    await processMailQueue(api.env, { now: new Date(Date.now() + 60_000), userId: asha.id, ignoreSchedule: true });
    expect(recipients).toEqual(["kept@example.com"]);
  });

  it("still mails a person whose lead was merged into another one, which deletes the first", async () => {
    await connectViaOAuth(asha);
    await confirmAndEnable(asha);
    await seedLead(asha, idOf(52), { email: "Meera@example.com", scoreRating: "hot" });
    await seedLead(asha, idOf(53), { email: "meera@example.com", scoreRating: "hot" });
    await asha.send("POST", "/mail/queue", { leadIds: [idOf(53)], sendNow: true });
    const lead = await asha.send("GET", `/leads/${idOf(53)}`);
    await asha.send("DELETE", `/leads/${idOf(53)}?version=${lead.body.version}`);
    expect((await processMailQueue(api.env, { now: NOW })).sent).toBe(1);
  });

  it("gives up mail that a cut-off run left behind, so that it blocks neither the cap nor its lead", async () => {
    await connectViaOAuth(asha);
    await confirmAndEnable(asha, { dailyCap: 1 });
    await seedLead(asha, idOf(54), { email: "lost@example.com", scoreRating: "hot" });
    await seedLead(asha, idOf(55), { email: "next@example.com", scoreRating: "hot" });
    await asha.send("POST", "/mail/queue", { leadIds: [idOf(54)], sendNow: true });
    await asha.send("POST", "/mail/queue", { leadIds: [idOf(55)], sendNow: true });
    sqlRun(
      "UPDATE mail_queue SET status = 'sending', sent_day = '2027-01-04', updated_at = ? WHERE lead_id = ?",
      NOW.toISOString(),
      idOf(54),
    );
    const at = (minutes: number) => ({ now: new Date(NOW.getTime() + minutes * 60 * 1000) });

    // It may still be on its way, and takes the only place of the day.
    expect((await processMailQueue(api.env, at(15))).sent).toBe(0);
    expect((await processMailQueue(api.env, at(75))).sent).toBe(1);
    const [lost] = sqlAll("SELECT status, last_error_code FROM mail_queue WHERE lead_id = ?", idOf(54));
    expect(lost).toEqual({ status: "failed", last_error_code: "interrupted" });
  });

  it("sends nothing more once the account is deleted in the middle of a run", async () => {
    await connectViaOAuth(asha);
    await confirmAndEnable(asha);
    for (const n of [48, 49]) await seedLead(asha, idOf(n), { email: `${n}@example.com`, scoreRating: "hot" });
    await asha.send("POST", "/mail/queue", { leadIds: [idOf(48), idOf(49)], sendNow: true });
    let sends = 0;
    setGmailTransport({
      fetcher: async (url) => {
        if (String(url).includes("/token")) return Response.json({ access_token: "ya29.ok" });
        if (String(url).includes("/revoke")) return Response.json({});
        sends++;
        expect((await asha.send("DELETE", "/account")).status).toBe(200);
        return Response.json({ id: "m-1", threadId: "t-1" });
      },
    });
    await processMailQueue(api.env, { now: NOW });
    expect(sends).toBe(1);
    expect(sqlAll("SELECT id FROM mail_queue")).toHaveLength(0);
  });

  it("does not queue a lead whose email field holds several addresses, as an opt-out would not match", async () => {
    await confirmAndEnable(asha);
    const fields = ["a@example.com, b@example.com", "a@example.com;b@example.com", "Asha <a@example.com>"];
    for (const [i, email] of fields.entries()) await seedLead(asha, idOf(90 + i), { email, scoreRating: "hot" });
    const res = await asha.send("POST", "/mail/queue", { rating: "hot", sendNow: true });
    expect(res.body.queued).toHaveLength(0);
    expect(res.body.skipped).toHaveLength(3);
  });

  it("stops remaining sends when reply is detected in Gmail thread (readonly scope) or marked manually", async () => {
    await connectViaOAuth(asha, { scope: `${GMAIL_SEND_SCOPE} ${GMAIL_READONLY_SCOPE} openid email` });
    await confirmAndEnable(asha);
    await seedLead(asha, idOf(50), { email: "replier@example.com", scoreRating: "warm" });
    await seedLead(asha, idOf(51), { email: "replier@example.com", scoreRating: "hot" });

    const event = idOf("e5");
    await asha.send("POST", "/events", eventInput(event));
    await asha.send("POST", `/leads/${idOf(50)}/sequence`);

    // Seed an already-sent email with a Gmail threadId.
    sqlRun(
      `INSERT INTO mail_queue (
         user_id, id, lead_id, lead_name, to_email, rating, subject, body, unsubscribe_token,
         status, attempts, max_attempts, scheduled_for, next_attempt_at, sent_at, sent_day,
         gmail_message_id, gmail_thread_id, created_at, updated_at
       ) VALUES (?, ?, ?, 'Replier', 'replier@example.com', 'hot', 'First', 'Body', 'tok-rep-1',
                 'sent', 1, 3, ?, ?, ?, '2027-01-03', 'msg-old', 'thr-replied', ?, ?)`,
      asha.id,
      idOf(59),
      idOf(50),
      NOW.toISOString(),
      NOW.toISOString(),
      NOW.toISOString(),
      NOW.toISOString(),
      NOW.toISOString(),
    );

    await asha.send("POST", "/mail/queue", { leadIds: [idOf(50), idOf(51)], sendNow: true });

    let sendCalls = 0;
    setGmailTransport({
      fetcher: async (url) => {
        const target = String(url);
        if (target.includes("/token")) return Response.json({ access_token: "ya29.ok" });
        if (target.includes("/threads/thr-replied")) {
          return Response.json({
            messages: [
              { payload: { headers: [{ name: "From", value: "asha.gmail@example.com" }] } },
              { payload: { headers: [{ name: "From", value: "Replier <replier@example.com>" }] } },
            ],
          });
        }
        sendCalls++;
        return Response.json({ id: "should-not-send" });
      },
    });

    const summary = await processMailQueue(api.env, { now: NOW });
    expect(summary.stoppedOnReply).toBe(1);
    expect(summary.sent).toBe(0);
    expect(sendCalls).toBe(0);

    const overview = await asha.send("GET", "/mail/overview");
    expect(overview.body.queue.filter((q: { status: string }) => q.status === "stopped")).toHaveLength(2);
    const seqs = await asha.send("GET", `/sequences?leadId=${idOf(50)}`);
    expect(seqs.body.sequences[0].status).toBe("replied");
  });

  it("retries transient failures against a real local HTTP server and recovers when it comes back", async () => {
    let failWith503 = true;
    const server = http.createServer((req, res) => {
      if (req.url?.startsWith("/token")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ access_token: "ya29.local" }));
        return;
      }
      if (req.url?.includes("/messages/send")) {
        if (failWith503) {
          res.writeHead(503, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: "Backend unavailable" } }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: "local-sent-1", threadId: "local-thr-1" }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;

    try {
      await connectViaOAuth(asha);
      await confirmAndEnable(asha);
      await seedLead(asha, idOf(60), { email: "local@example.com", scoreRating: "hot" });
      await asha.send("POST", "/mail/queue", { leadIds: [idOf(60)], sendNow: true });

      setGmailTransport({
        fetcher: (...args) => fetch(...args),
        tokenUrl: `http://127.0.0.1:${port}/token`,
        gmailApiBase: `http://127.0.0.1:${port}`,
      });

      const first = await processMailQueue(api.env, { now: NOW });
      expect(first.retried).toBe(1);
      expect(first.sent).toBe(0);

      // Server comes back; after backoff window elapses, item sends successfully.
      failWith503 = false;
      const later = new Date(NOW.getTime() + 6 * 60 * 1000);
      const second = await processMailQueue(api.env, { now: later });
      expect(second.sent).toBe(1);
      expect(second.failed).toBe(0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("runs via the Worker scheduled() cron handler", async () => {
    await connectViaOAuth(asha);
    await confirmAndEnable(asha);
    await seedLead(asha, idOf(70), { email: "cron@example.com", scoreRating: "warm" });
    await asha.send("POST", "/mail/queue", { leadIds: [idOf(70)], sendNow: true });

    let called = false;
    setGmailTransport({
      fetcher: async (url) => {
        if (String(url).includes("/token")) return Response.json({ access_token: "ya29.cron" });
        called = true;
        return Response.json({ id: "cron-msg-1", threadId: "cron-thr-1" });
      },
    });

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const pending: Promise<unknown>[] = [];
    await worker.scheduled!(
      { cron: "*/15 * * * *", scheduledTime: NOW.getTime(), noRetry() {} } as ScheduledController,
      api.env,
      { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException() {} } as ExecutionContext,
    );
    await Promise.all(pending);
    expect(called).toBe(true);

    const overview = await asha.send("GET", "/mail/overview");
    expect(overview.body.queue[0].status).toBe("sent");
    expect(overview.body.sentToday).toBe(1);
  });
});

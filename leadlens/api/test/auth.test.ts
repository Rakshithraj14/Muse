import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, UnsecuredJWT } from "jose";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CLIENT_ID, createApi, WEB } from "./helpers";

type Keys = Awaited<ReturnType<typeof generateKeyPair>>;
let google: Keys;
let stranger: Keys;
let certs: Parameters<typeof createLocalJWKSet>[0];
/** Stands in for Google's key endpoint. */
const fetchKeys = vi.fn<() => Promise<Response>>();

beforeAll(async () => {
  google = await generateKeyPair("RS256");
  stranger = await generateKeyPair("RS256");
  certs = { keys: [{ ...(await exportJWK(google.publicKey)), kid: "g1", alg: "RS256", use: "sig" }] };
});

beforeEach(() => {
  // Google's keys are kept between requests, so each test needs a fresh copy of the API.
  vi.resetModules();
  fetchKeys.mockReset().mockImplementation(async () => Response.json(certs));
  vi.stubGlobal("fetch", fetchKeys);
  for (const method of ["error", "warn"] as const) vi.spyOn(console, method).mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function freshApi() {
  const helpers: { createApi: typeof createApi } = await import("./helpers");
  return helpers.createApi();
}

const HOUR = 3600;
const now = () => Math.floor(Date.now() / 1000);

function googleToken(
  claims: Record<string, unknown> = {},
  { key = google.privateKey, kid = "g1" }: { key?: Keys["privateKey"]; kid?: string } = {},
): Promise<string> {
  const payload = {
    iss: "https://accounts.google.com",
    aud: CLIENT_ID,
    sub: "google-1",
    email: "asha@example.com",
    email_verified: true,
    name: "Asha Rao",
    picture: "https://example.com/a.png",
    iat: now(),
    exp: now() + HOUR,
    ...claims,
  };
  return new SignJWT(payload).setProtectedHeader({ alg: "RS256", kid }).sign(key);
}

describe("POST /auth/google", () => {
  it("signs in and the session works on /auth/me", async () => {
    const api = await freshApi();
    const reply = await api.send("POST", "/auth/google", { body: { credential: await googleToken() } });
    expect(reply.status).toBe(200);
    expect(reply.body.user).toMatchObject({ email: "asha@example.com", name: "Asha Rao", avatarUrl: "https://example.com/a.png" });
    expect(Date.parse(reply.body.expiresAt)).toBeGreaterThan(Date.now());

    const me = await api.send("GET", "/auth/me", { headers: { Authorization: `Bearer ${reply.body.token}` } });
    expect(me).toMatchObject({ status: 200, body: { user: reply.body.user } });
  });

  it.each<[string, () => Promise<string> | string]>([
    ["expired", () => googleToken({ iat: now() - 2 * HOUR, exp: now() - HOUR })],
    ["never expiring", () => googleToken({ exp: undefined })],
    ["meant for another app", () => googleToken({ aud: "other.apps.googleusercontent.com" })],
    ["from another issuer", () => googleToken({ iss: "https://evil.example.com" })],
    ["signed by someone else", () => googleToken({}, { key: stranger.privateKey })],
    ["signed with an unknown key", () => googleToken({}, { key: stranger.privateKey, kid: "x" })],
    ["without a subject", () => googleToken({ sub: undefined })],
    ["not a token", () => "nonsense"],
    ["unsigned", () => new UnsecuredJWT({ sub: "google-1", aud: CLIENT_ID }).encode()],
    [
      "signed with the client id as a shared secret",
      () =>
        new SignJWT({ sub: "google-1", iss: "https://accounts.google.com", aud: CLIENT_ID, exp: now() + HOUR })
          .setProtectedHeader({ alg: "HS256", kid: "g1" })
          .sign(new TextEncoder().encode(CLIENT_ID)),
    ],
  ])("rejects a token that is %s", async (_case, token) => {
    const api = await freshApi();
    const reply = await api.send("POST", "/auth/google", { body: { credential: await token() } });
    expect(reply).toMatchObject({ status: 401, body: { error: { code: "invalid_google_token" } } });
    expect(api.db.sqlite.prepare("SELECT * FROM users").all()).toEqual([]);
  });

  it.each([{ email: undefined }, { email_verified: false }, { email_verified: undefined }])(
    "rejects and logs an account without a verified email: %o",
    async (claims) => {
      const api = await freshApi();
      const reply = await api.send("POST", "/auth/google", { body: { credential: await googleToken(claims) } });
      expect(reply).toMatchObject({ status: 403, body: { error: { code: "email_not_verified" } } });
      expect(console.warn).toHaveBeenCalled();
    },
  );

  it("asks to retry while Google is down, and recovers when it is back", async () => {
    const api = await freshApi();
    const body = { credential: await googleToken() };
    fetchKeys.mockRejectedValueOnce(new TypeError("network down"));
    expect(await api.send("POST", "/auth/google", { body })).toMatchObject({ status: 503, body: { error: { code: "google_unavailable" } } });
    fetchKeys.mockResolvedValueOnce(new Response("oops", { status: 500 }));
    expect((await api.send("POST", "/auth/google", { body })).status).toBe(503);
    expect((await api.send("POST", "/auth/google", { body })).status).toBe(200);
  });

  it("makes one user when the first sign-in arrives twice at once", async () => {
    const api = await freshApi();
    const body = { credential: await googleToken() };
    const replies = await Promise.all([1, 2, 3].map(() => api.send("POST", "/auth/google", { body })));
    expect(new Set(replies.map((reply) => reply.body.user.id)).size).toBe(1);
  });

  it("knows a user by Google id when the email changes, and keeps a name Google leaves out", async () => {
    const api = await freshApi();
    const first = await api.send("POST", "/auth/google", { body: { credential: await googleToken() } });
    const credential = await googleToken({ email: "new@example.com", name: undefined, picture: undefined });
    const second = await api.send("POST", "/auth/google", { body: { credential } });
    expect(second.body.user).toEqual({ ...first.body.user, email: "new@example.com" });
  });

  it.each([undefined, "", "REPLACE_WITH_GOOGLE_CLIENT_ID"])("refuses everyone when the client id is %s", async (id) => {
    const api = await freshApi();
    api.env.GOOGLE_CLIENT_ID = id;
    const credential = await googleToken({ aud: id });
    expect((await api.send("POST", "/auth/google", { body: { credential } })).status).toBe(500);
  });

  it.each([["{", "invalid_json"], [{}, "invalid_request"], [{ credential: 5 }, "invalid_request"], [null, "invalid_request"]])(
    "rejects the body %j",
    async (body, code) => {
      const reply = await (await freshApi()).send("POST", "/auth/google", { body });
      expect(reply).toMatchObject({ status: 400, body: { error: { code } } });
    },
  );
});

describe("sessions", () => {
  const sign = (secret: string, claims: Record<string, unknown> = {}) =>
    new SignJWT({ iss: "leadlens-api", aud: "leadlens", exp: now() + HOUR, ...claims })
      .setProtectedHeader({ alg: "HS256" })
      .sign(new TextEncoder().encode(secret));

  it("rejects missing, forged, expired and foreign tokens", async () => {
    const api = await freshApi();
    const { id } = await api.signIn("asha");
    const secret = api.env.SESSION_SECRET!;
    const valid = await sign(secret, { sub: id });
    const status = async (Authorization?: string) =>
      (await api.send("GET", "/auth/me", { headers: Authorization ? { Authorization } : {} })).status;

    expect(await status(`Bearer ${valid}`)).toBe(200);
    expect(await status()).toBe(401);
    expect(await status(valid)).toBe(401);
    expect(await status("Bearer nonsense")).toBe(401);
    expect(await status(`Bearer ${await sign("another-secret-of-sufficient-length", { sub: id })}`)).toBe(401);
    expect(await status(`Bearer ${await sign(secret, { sub: id, exp: now() - 1 })}`)).toBe(401);
    expect(await status(`Bearer ${await sign(secret, { sub: id, exp: undefined })}`)).toBe(401);
    expect(await status(`Bearer ${await sign(secret, { sub: id, aud: "other" })}`)).toBe(401);
    expect(await status(`Bearer ${await sign(secret)}`)).toBe(401);
    expect(await status(`Bearer ${await googleToken({ sub: id })}`)).toBe(401);
    const unsigned = new UnsecuredJWT({ sub: id, iss: "leadlens-api", aud: "leadlens", exp: now() + HOUR });
    expect(await status(`Bearer ${unsigned.encode()}`)).toBe(401);
  });

  it("ends when the user is removed", async () => {
    const api = await freshApi();
    const asha = await api.signIn("asha");
    api.db.sqlite.exec("DELETE FROM users");
    expect((await asha.send("GET", "/leads")).status).toBe(401);
  });

  it("refuses to run with a missing or short secret", async () => {
    const api = await freshApi();
    const asha = await api.signIn("asha");
    for (const secret of [undefined, "", "short"]) {
      api.env.SESSION_SECRET = secret;
      expect((await asha.send("GET", "/auth/me")).status).toBe(500);
    }
  });
});

describe("CORS", () => {
  it("answers only the listed web origins", async () => {
    const api = await freshApi();
    const allowed = async (method: string, Origin: string) =>
      (await api.send(method, "/leads", { headers: { Origin } })).headers.get("Access-Control-Allow-Origin");
    expect(await allowed("OPTIONS", WEB)).toBe(WEB);
    // Errors need it too, or the web app cannot see that the session ended.
    expect(await allowed("GET", WEB)).toBe(WEB);
    expect(await allowed("OPTIONS", "https://evil.example.com")).toBeNull();
    api.env.ALLOWED_ORIGINS = "";
    expect(await allowed("OPTIONS", WEB)).toBeNull();
  });
});

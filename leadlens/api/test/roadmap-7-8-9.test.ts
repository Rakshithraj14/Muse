import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApi, eventInput, idOf, leadInput, type Send } from "./helpers";

const JPEG = "/9j/4AAQSkZJRg==";
const SCAN_ID = idOf(10);
const SUMMARY_ID = idOf(20);
const EVENT_ID = idOf(30);
const LEAD_1 = idOf(41);
const LEAD_2 = idOf(42);
const LEAD_3 = idOf(43);

let api: ReturnType<typeof createApi>;
let asha: Send;
let ashaId: string;
let ravi: Send;
let originalFetch: typeof fetch;

function setPlan(userId: string, plan: "free" | "pro" | "team") {
  api.db.sqlite.prepare("UPDATE users SET plan = ? WHERE id = ?").run(plan, userId);
}

function gpunetReply(payload: unknown, status = 200) {
  return new Response(
    JSON.stringify({
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify(payload) } }],
    }),
    { status, headers: { "Content-Type": "application/json" } },
  );
}

beforeEach(async () => {
  originalFetch = globalThis.fetch;
  api = createApi();
  api.env.GPUNET_API_KEY = "test-key";
  api.env.AI_PROVIDER = "gpunet";
  ({ send: asha, id: ashaId } = await api.signIn("asha"));
  ({ send: ravi } = await api.signIn("ravi"));
  setPlan(ashaId, "pro");
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("Roadmap #7: Event poster AI extraction", () => {
  it("extracts valid event name, date, and location and counts 1 scan", async () => {
    globalThis.fetch = vi.fn(async () =>
      gpunetReply({ event: { name: "Bharat SaaS Expo", date: "2027-02-14", location: "Hall 4, Bengaluru" } }),
    ) as unknown as typeof fetch;

    const reply = await asha("POST", "/ai/event-poster", {
      id: SCAN_ID,
      image: { mimeType: "image/jpeg", data: JPEG },
    });
    expect(reply.status).toBe(200);
    expect(reply.body.event).toEqual({
      name: "Bharat SaaS Expo",
      date: "2027-02-14",
      location: "Hall 4, Bengaluru",
    });
    expect(reply.body.unclear).toEqual([]);
    expect(reply.body.quota.used).toBe(1);
  });

  it("clears impossible or ambiguous dates and flags them as unclear", async () => {
    globalThis.fetch = vi.fn(async () =>
      gpunetReply({ event: { name: "Design Fair", date: "2027-02-30", location: "Mumbai" } }),
    ) as unknown as typeof fetch;

    const reply = await asha("POST", "/ai/event-poster", {
      id: SCAN_ID,
      image: { mimeType: "image/jpeg", data: JPEG },
    });
    expect(reply.status).toBe(200);
    expect(reply.body.event).toEqual({ name: "Design Fair", date: "", location: "Mumbai" });
    expect(reply.body.unclear).toEqual(["date"]);
  });

  it("blocks free users without calling the AI provider", async () => {
    setPlan(ashaId, "free");
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const reply = await asha("POST", "/ai/event-poster", {
      id: SCAN_ID,
      image: { mimeType: "image/jpeg", data: JPEG },
    });
    expect(reply.status).toBe(402);
    expect(reply.body.error.code).toBe("plan_required");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("handles concurrent duplicate requests atomically and returns cached result after completion", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    globalThis.fetch = vi.fn(async () => {
      await gate;
      return gpunetReply({ event: { name: "Expo Live", date: "2027-03-01", location: "Pune" } });
    }) as unknown as typeof fetch;

    const first = asha("POST", "/ai/event-poster", {
      id: SCAN_ID,
      image: { mimeType: "image/jpeg", data: JPEG },
    });
    await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1));

    const second = await asha("POST", "/ai/event-poster", {
      id: SCAN_ID,
      image: { mimeType: "image/jpeg", data: JPEG },
    });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("scan_running");

    release();
    const firstReply = await first;
    expect(firstReply.status).toBe(200);

    // Repeating after completion returns the cached extraction and does not double-charge.
    const repeat = await asha("POST", "/ai/event-poster", {
      id: SCAN_ID,
      image: { mimeType: "image/jpeg", data: JPEG },
    });
    expect(repeat.status).toBe(200);
    expect(repeat.body.event.name).toBe("Expo Live");
    expect(repeat.body.quota.used).toBe(1);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it("refunds quota on a provider outage, counts malformed JSON and refusals, and recovers with a new id", async () => {
    globalThis.fetch = vi.fn(async () => new Response("rate limited", { status: 429 })) as unknown as typeof fetch;
    const throttled = await asha("POST", "/ai/event-poster", {
      id: SCAN_ID,
      image: { mimeType: "image/jpeg", data: JPEG },
    });
    expect(throttled.status).toBe(503);
    expect((await asha("GET", "/ai/quota")).body.quota.used).toBe(0);

    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: "not json" } }] }), { status: 200 }),
    ) as unknown as typeof fetch;
    const badJson = await asha("POST", "/ai/event-poster", {
      id: SCAN_ID,
      image: { mimeType: "image/jpeg", data: JPEG },
    });
    expect(badJson.status).toBe(502);
    expect(badJson.body.quota.used).toBe(1);
    expect((await asha("GET", "/ai/quota")).body.quota.used).toBe(1);

    const refusedBody = { choices: [{ message: { content: "" }, finish_reason: "content_filter" }] };
    globalThis.fetch = vi.fn(async () => Response.json(refusedBody)) as unknown as typeof fetch;
    const refused = await asha("POST", "/ai/event-poster", { id: idOf(31), image: { mimeType: "image/jpeg", data: JPEG } });
    expect(refused).toMatchObject({ status: 422, body: { error: { code: "poster_refused" }, quota: { used: 2 } } });

    globalThis.fetch = vi.fn(async () =>
      gpunetReply({ event: { name: "Recovered Expo", date: "2027-04-02", location: "Surat" } }),
    ) as unknown as typeof fetch;
    const recovered = await asha("POST", "/ai/event-poster", {
      id: idOf(32),
      image: { mimeType: "image/jpeg", data: JPEG },
    });
    expect(recovered.status).toBe(200);
    expect(recovered.body.event.name).toBe("Recovered Expo");
    expect((await asha("GET", "/ai/quota")).body.quota.used).toBe(3);
  });

  it("rejects reusing a poster scan ID for an event summary (id_conflict)", async () => {
    globalThis.fetch = vi.fn(async () =>
      gpunetReply({ event: { name: "Expo", date: "2027-02-01", location: "Delhi" } }),
    ) as unknown as typeof fetch;
    await asha("POST", "/ai/event-poster", { id: SCAN_ID, image: { mimeType: "image/jpeg", data: JPEG } });
    await asha("POST", "/events", eventInput(EVENT_ID));
    await asha("POST", "/leads", leadInput(LEAD_1, { eventId: EVENT_ID }));

    const conflict = await asha("POST", "/ai/event-summary", { id: SCAN_ID, eventId: EVENT_ID });
    expect(conflict.status).toBe(409);
    expect(conflict.body.error.code).toBe("id_conflict");
  });

  it("supports Gemini fallback for event poster extraction", async () => {
    api.env.AI_PROVIDER = "gemini";
    api.env.GEMINI_API_KEY = "gem-key";
    api.env.GEMINI_MODEL = "gemini-2.5-flash";
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: "STOP",
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      event: { name: "Gemini Summit", date: "2027-06-15", location: "Hyderabad" },
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;

    const reply = await asha("POST", "/ai/event-poster", {
      id: idOf(15),
      image: { mimeType: "image/jpeg", data: JPEG },
    });
    expect(reply.status).toBe(200);
    expect(reply.body.event).toEqual({ name: "Gemini Summit", date: "2027-06-15", location: "Hyderabad" });
  });
});

describe("Roadmap #7: AI event summary", () => {
  it("computes authoritative server counts, strips em-dashes, and syncs/exports aiSummary", async () => {
    await asha("POST", "/events", eventInput(EVENT_ID, { name: "Textile Expo", date: "2026-12-20", location: "Surat" }));
    await asha(
      "POST",
      "/leads",
      leadInput(LEAD_1, {
        eventId: EVENT_ID,
        scoreRating: "hot",
        scorePoints: 88,
        scoreWhy: "Direct buyer",
        scorePitch: "Share samples",
      }),
    );
    await asha(
      "POST",
      "/leads",
      leadInput(LEAD_2, {
        eventId: EVENT_ID,
        scoreRating: "warm",
        scorePoints: 55,
        scoreWhy: "Possible fit",
        scorePitch: "Send catalog",
      }),
    );
    await asha(
      "POST",
      "/leads",
      leadInput(LEAD_3, {
        eventId: EVENT_ID,
        scoreRating: "cold",
        scorePoints: 20,
        scoreWhy: "Small vendor",
        scorePitch: "Connect later",
      }),
    );

    globalThis.fetch = vi.fn(async () =>
      gpunetReply({
        overview: "Strong show — three varied leads collected.",
        highlights: ["1 hot buyer ready for samples — high priority", "Warm lead requested catalog"],
        followUpFocus: "Call the hot lead first — follow up with warm lead within 48 hours.",
        leadCount: 999, // Must be ignored in favor of server counts!
      }),
    ) as unknown as typeof fetch;

    const reply = await asha("POST", "/ai/event-summary", { id: SUMMARY_ID, eventId: EVENT_ID });
    expect(reply.status).toBe(200);
    expect(reply.body.summary).toMatchObject({
      leadCount: 3,
      hotCount: 1,
      warmCount: 1,
      coldCount: 1,
    });
    expect(reply.body.summary.overview).not.toContain("—");
    expect(reply.body.summary.followUpFocus).not.toContain("—");

    const patched = await asha("PATCH", `/events/${EVENT_ID}`, {
      aiSummary: reply.body.summary,
      version: 1,
      updatedAt: "2027-01-01T12:00:00.000Z",
    });
    expect(patched.status).toBe(200);
    expect(patched.body.aiSummary.leadCount).toBe(3);

    const exported = await asha("GET", "/account/export?format=json");
    expect(exported.status).toBe(200);
    expect(exported.body.events[0].aiSummary.overview).toContain("three varied leads");
  });

  it("refuses events with 0 leads or missing/foreign events without charging quota", async () => {
    await asha("POST", "/events", eventInput(EVENT_ID));
    const empty = await asha("POST", "/ai/event-summary", { id: SUMMARY_ID, eventId: EVENT_ID });
    expect(empty.status).toBe(422);
    expect(empty.body.error.code).toBe("no_leads");

    const missing = await asha("POST", "/ai/event-summary", { id: idOf(21), eventId: idOf(99) });
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("event_not_found");

    // Ravi cannot summarize Asha's event.
    const { id: raviId } = await api.signIn("ravi-pro");
    setPlan(raviId, "pro");
    await asha("POST", "/leads", leadInput(LEAD_1, { eventId: EVENT_ID }));
    const foreign = await ravi("POST", "/ai/event-summary", { id: idOf(22), eventId: EVENT_ID });
    expect(foreign.status).toBe(402); // ravi is free -> blocked first; also test pro foreign user:
    const { send: raviPro } = await api.signIn("ravi-pro");
    const foreignPro = await raviPro("POST", "/ai/event-summary", { id: idOf(22), eventId: EVENT_ID });
    expect(foreignPro.status).toBe(404);
    expect((await asha("GET", "/ai/quota")).body.quota.used).toBe(0);
  });

  it.each([
    ["malformed", { message: { content: "not json" } }, 502, "ai_bad_answer"],
    ["refused", { message: { content: "" }, finish_reason: "content_filter" }, 422, "summary_refused"],
  ])("counts a %s answer once", async (_name, choice, status, code) => {
    await asha("POST", "/events", eventInput(EVENT_ID));
    await asha("POST", "/leads", leadInput(LEAD_1, { eventId: EVENT_ID }));
    globalThis.fetch = vi.fn(async () => Response.json({ choices: [choice] })) as unknown as typeof fetch;
    for (let attempt = 0; attempt < 2; attempt++) {
      const failed = await asha("POST", "/ai/event-summary", { id: SUMMARY_ID, eventId: EVENT_ID });
      expect(failed).toMatchObject({ status, body: { error: { code }, quota: { used: 1 } } });
    }
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it("refunds quota on provider failure and recovers on retry", async () => {
    await asha("POST", "/events", eventInput(EVENT_ID));
    await asha("POST", "/leads", leadInput(LEAD_1, { eventId: EVENT_ID }));

    globalThis.fetch = vi.fn(async () => new Response("server error", { status: 502 })) as unknown as typeof fetch;
    const failed = await asha("POST", "/ai/event-summary", { id: SUMMARY_ID, eventId: EVENT_ID });
    expect(failed.status).toBe(503);
    expect((await asha("GET", "/ai/quota")).body.quota.used).toBe(0);

    globalThis.fetch = vi.fn(async () =>
      gpunetReply({
        overview: "Solid single lead from the booth.",
        highlights: ["Follow up on pricing"],
        followUpFocus: "Send intro email today.",
      }),
    ) as unknown as typeof fetch;
    const ok = await asha("POST", "/ai/event-summary", { id: SUMMARY_ID, eventId: EVENT_ID });
    expect(ok.status).toBe(200);
    expect((await asha("GET", "/ai/quota")).body.quota.used).toBe(1);
  });
});

describe("Roadmap #8: Favourite and archive contacts", () => {
  it("accepts legacy creates without isFavorite/archivedAt and retries idempotently", async () => {
    const first = await asha("POST", "/leads", leadInput(LEAD_1));
    expect(first.status).toBe(201);
    expect(first.body.isFavorite).toBe(false);
    expect(first.body.archivedAt).toBeNull();

    // Idempotent retry omitting optional fields matches saved default row.
    const retry = await asha("POST", "/leads", leadInput(LEAD_1));
    expect(retry.status).toBe(200);
    expect(retry.body.id).toBe(LEAD_1);
  });

  it("syncs starring, archiving, and restoring, and rejects invalid archivedAt", async () => {
    await asha("POST", "/leads", leadInput(LEAD_1));

    const starred = await asha("PATCH", `/leads/${LEAD_1}`, {
      isFavorite: true,
      version: 1,
      updatedAt: "2027-01-01T10:00:00.000Z",
    });
    expect(starred.status).toBe(200);
    expect(starred.body.isFavorite).toBe(true);

    const archived = await asha("PATCH", `/leads/${LEAD_1}`, {
      archivedAt: "2027-01-01T10:05:00.000Z",
      version: 2,
      updatedAt: "2027-01-01T10:05:00.000Z",
    });
    expect(archived.status).toBe(200);
    expect(archived.body.archivedAt).toBe("2027-01-01T10:05:00.000Z");

    const bad = await asha("PATCH", `/leads/${LEAD_1}`, {
      archivedAt: "not-a-date",
      version: 3,
      updatedAt: "2027-01-01T10:06:00.000Z",
    });
    expect(bad.status).toBe(400);

    const restored = await asha("PATCH", `/leads/${LEAD_1}`, {
      archivedAt: null,
      version: 3,
      updatedAt: "2027-01-01T10:07:00.000Z",
    });
    expect(restored.status).toBe(200);
    expect(restored.body.archivedAt).toBeNull();
    expect(restored.body.isFavorite).toBe(true);

    const exported = await asha("GET", "/account/export?format=json");
    expect(exported.body.leads[0]).toMatchObject({ isFavorite: 1, archivedAt: null });
  });
});

describe("Roadmap #9: E-card photoUrl, LinkedIn, and Calendly", () => {
  const baseCard = {
    slug: "asha-rao",
    visibility: "public" as const,
    hiddenFields: [] as string[],
    leadForm: true,
    name: "Asha Rao",
    title: "Founder",
    company: "Rao Textiles",
    phone: "+91 98450 12345",
    email: "asha@example.com",
    website: "raotextiles.in",
    location: "Surat",
    bio: "Helping brands source sustainably.",
  };

  it("saves, serves publicly, emits og:image for https photoUrl, and hides fields cleanly", async () => {
    const saved = await asha("PUT", "/card", {
      ...baseCard,
      photoUrl: "https://cdn.example.com/asha.jpg",
      linkedin: "linkedin.com/in/asha-rao",
      calendly: "calendly.com/asha-rao/15min",
    });
    expect(saved.status).toBe(200);
    expect(saved.body.card).toMatchObject({
      photoUrl: "https://cdn.example.com/asha.jpg",
      linkedin: "linkedin.com/in/asha-rao",
      calendly: "calendly.com/asha-rao/15min",
    });

    const pub = await asha("GET", "/public/cards/asha-rao");
    expect(pub.status).toBe(200);
    expect(pub.body.photoUrl).toBe("https://cdn.example.com/asha.jpg");
    expect(pub.body.calendly).toBe("calendly.com/asha-rao/15min");

    const og = await api.send("GET", "/c/asha-rao");
    expect(og.status).toBe(200);
    expect(new TextDecoder().decode(og.body)).toContain('property="og:image" content="https://cdn.example.com/asha.jpg"');

    // Now hide photoUrl, linkedin, and calendly: nothing may leak on public JSON or OG HTML.
    await asha("PUT", "/card", {
      ...baseCard,
      photoUrl: "https://cdn.example.com/asha.jpg",
      linkedin: "linkedin.com/in/asha-rao",
      calendly: "calendly.com/asha-rao/15min",
      hiddenFields: ["photoUrl", "linkedin", "calendly"],
    });
    const hiddenPub = await asha("GET", "/public/cards/asha-rao");
    expect(hiddenPub.body.photoUrl).toBe("");
    expect(hiddenPub.body.linkedin).toBe("");
    expect(hiddenPub.body.calendly).toBe("");

    const hiddenOg = await api.send("GET", "/c/asha-rao");
    expect(new TextDecoder().decode(hiddenOg.body)).not.toContain("og:image");
  });

  it("rejects unsafe photoUrl and non-Calendly links", async () => {
    const svg = await asha("PUT", "/card", {
      ...baseCard,
      photoUrl: "data:image/svg+xml;base64,PHN2Zz4=",
    });
    expect(svg.status).toBe(400);

    const jsPhoto = await asha("PUT", "/card", {
      ...baseCard,
      photoUrl: "javascript:alert(1)",
    });
    expect(jsPhoto.status).toBe(400);

    const evilCal = await asha("PUT", "/card", {
      ...baseCard,
      calendly: "https://evil.example.com/calendly.com/fake",
    });
    expect(evilCal.status).toBe(400);

    const credCal = await asha("PUT", "/card", {
      ...baseCard,
      calendly: "https://user:pass@calendly.com/asha",
    });
    expect(credCal.status).toBe(400);
  });

  it("accepts base64 PNG photoUrl without leaking it into og:image", async () => {
    const pngDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2mQAAAAASUVORK5CYII=";
    const saved = await asha("PUT", "/card", { ...baseCard, photoUrl: pngDataUrl });
    expect(saved.status).toBe(200);
    expect(saved.body.card.photoUrl).toBe(pngDataUrl);

    const og = await api.send("GET", "/c/asha-rao");
    expect(new TextDecoder().decode(og.body)).not.toContain("data:image/png");
  });
});

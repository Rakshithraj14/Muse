import { cloneDefaultMessageMatrix } from "@leadlens/shared/messages";
import { cloneDefaultCriteria, DEFAULT_SCORING_CRITERIA, totalCriteriaPoints } from "@leadlens/shared/scoring";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkAllocatedCriteria } from "../src/ai/scoring-criteria";
import { createApi, idOf, leadInput } from "./helpers";

const gpunet = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const says = (content: unknown, finishReason = "stop") =>
  Response.json({
    choices: [
      {
        message: { content: typeof content === "string" ? content : JSON.stringify(content) },
        finish_reason: finishReason,
      },
    ],
  });

let api: ReturnType<typeof createApi>;
let owner: Awaited<ReturnType<typeof api.signIn>>;

const BASE_CARD = {
  slug: "rakshith-raj",
  visibility: "public",
  hiddenFields: [],
  leadForm: true,
  name: "Rakshith Raj",
  title: "SE",
  company: "GPU.NET",
  phone: "7795356018",
  email: "rakshith@gpu.net",
  website: "gpu.net",
  location: "Bengaluru",
  bio: "Building decentralized GPU compute.",
};

beforeEach(async () => {
  vi.stubGlobal("fetch", gpunet);
  for (const method of ["error", "warn"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  gpunet.mockReset();
  api = createApi();
  Object.assign(api.env, { GPUNET_API_KEY: "test-key" });
  owner = await api.signIn("rakshith");
  api.db.sqlite.exec("UPDATE users SET plan = 'pro'");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("e-card branding and LinkedIn fields", () => {
  it("saves brandColor, linkedin, and logoUrl and adapts public card colour to company profile", async () => {
    await owner.send("PUT", "/company-profile", {
      company: "GPU.NET",
      offering: "GPU cloud",
      idealCustomer: "AI startups",
      brandColor: "#FF6A00",
    });

    // Card without explicit brandColor falls back to company profile's brandColor on public view.
    const saved = await owner.send("PUT", "/card", {
      ...BASE_CARD,
      linkedin: "https://www.linkedin.com/in/rakshith-raj-m-48344b2aa/",
      logoUrl: "https://cdn.example.com/logo.png",
    });
    expect(saved.status).toBe(200);
    expect(saved.body.card.linkedin).toBe("https://www.linkedin.com/in/rakshith-raj-m-48344b2aa/");
    expect(saved.body.card.logoUrl).toBe("https://cdn.example.com/logo.png");
    expect(saved.body.card.brandColor).toBeUndefined();

    const pub = await api.send("GET", "/public/cards/rakshith-raj");
    expect(pub.status).toBe(200);
    expect(pub.body.brandColor).toBe("#ff6a00");

    // Explicit card brandColor overrides company brandColor.
    const override = await owner.send("PUT", "/card", {
      ...BASE_CARD,
      brandColor: "#334155",
      linkedin: "rakshith-raj",
    });
    expect(override.status).toBe(200);
    expect((await api.send("GET", "/public/cards/rakshith-raj")).body.brandColor).toBe("#334155");

    // Hiding linkedin removes it from public response without trace.
    await owner.send("PUT", "/card", {
      ...BASE_CARD,
      brandColor: "#334155",
      linkedin: "rakshith-secret-handle",
      hiddenFields: ["linkedin"],
    });
    const hiddenPub = await api.send("GET", "/public/cards/rakshith-raj");
    expect(hiddenPub.body.linkedin).toBe("");
    expect(JSON.stringify(hiddenPub.body)).not.toContain("rakshith-secret-handle");
  });

  it("rejects invalid brand colours and unsafe logo URLs", async () => {
    expect((await owner.send("PUT", "/card", { ...BASE_CARD, brandColor: "orange" })).status).toBe(400);
    expect((await owner.send("PUT", "/card", { ...BASE_CARD, brandColor: "#fff" })).status).toBe(400);
    expect(
      (await owner.send("PUT", "/card", { ...BASE_CARD, logoUrl: "data:image/svg+xml;base64,PHN2Zz4=" })).status,
    ).toBe(400);
    expect((await owner.send("PUT", "/card", { ...BASE_CARD, logoUrl: "javascript:alert(1)" })).status).toBe(400);
    expect((await owner.send("PUT", "/card", { ...BASE_CARD, logoUrl: "http://insecure.example/a.png" })).status).toBe(
      400,
    );
  });

  it("uses brandColor in OG preview HTML", async () => {
    await owner.send("PUT", "/card", { ...BASE_CARD, brandColor: "#ff6a00" });
    const og = await api.send("GET", "/c/rakshith-raj");
    expect(og.status).toBe(200);
    const html = new TextDecoder().decode(og.body as Uint8Array);
    expect(html).toContain("color:#ff6a00");
  });
});

describe("scoring criteria API (Roadmap #5)", () => {
  it("returns 6 default criteria summing to 100 when unset", async () => {
    const res = await owner.send("GET", "/scoring-criteria");
    expect(res.status).toBe(200);
    expect(res.body.config.mode).toBe("default");
    expect(res.body.config.criteria).toHaveLength(6);
    expect(totalCriteriaPoints(res.body.config.criteria)).toBe(100);
    expect(res.body.config.criteria.map((c: { name: string }) => c.name)).toEqual(
      DEFAULT_SCORING_CRITERIA.map((c) => c.name),
    );
  });

  it("validates total = 100 and unique names on PUT, then saves and resets cleanly", async () => {
    const badTotal = cloneDefaultCriteria();
    badTotal[0]!.points = 40; // total = 115
    expect((await owner.send("PUT", "/scoring-criteria", { criteria: badTotal, mode: "custom" })).status).toBe(400);

    const dupNames = cloneDefaultCriteria();
    dupNames[1]!.name = "role & seniority";
    expect((await owner.send("PUT", "/scoring-criteria", { criteria: dupNames, mode: "custom" })).status).toBe(400);

    const custom = cloneDefaultCriteria();
    custom[0]!.points = 35;
    custom[1]!.points = 15;
    custom[0]!.name = "Buying authority";
    custom[0]!.guidance = "VP or founder with GPU budget.";
    const saved = await owner.send("PUT", "/scoring-criteria", { criteria: custom, mode: "custom" });
    expect(saved.status).toBe(200);
    expect(saved.body.config.mode).toBe("custom");
    expect(saved.body.config.criteria[0].name).toBe("Buying authority");

    const loaded = await owner.send("GET", "/scoring-criteria");
    expect(loaded.body.config.criteria[0].points).toBe(35);

    const reset = await owner.send("DELETE", "/scoring-criteria");
    expect(reset.status).toBe(200);
    expect(reset.body.config.mode).toBe("default");
    expect(totalCriteriaPoints(reset.body.config.criteria)).toBe(100);
  });

  it("recovers from corrupted DB JSON by falling back to defaults", async () => {
    api.db.sqlite
      .prepare("INSERT INTO scoring_criteria (user_id, criteria_json, mode, updated_at) VALUES (?, '{bad', 'custom', ?)")
      .run(owner.id, new Date().toISOString());
    const res = await owner.send("GET", "/scoring-criteria");
    expect(res.status).toBe(200);
    expect(res.body.config.mode).toBe("default");
    expect(res.body.config.criteria).toHaveLength(6);
  });

  it("allocates 100 points via AI and normalizes slight model drift", async () => {
    await owner.send("PUT", "/company-profile", {
      company: "GPU.NET",
      offering: "GPU clusters",
      idealCustomer: "AI startups and ML teams",
    });

    // Returns weights summing to 99; server normalizes strictly to 100!
    gpunet.mockResolvedValueOnce(
      says({
        criteria: DEFAULT_SCORING_CRITERIA.map((c, i) => ({
          id: c.id,
          name: c.name,
          guidance: `Custom guidance for ${c.name}`,
          points: i === 0 ? 29 : i === 1 ? 30 : 10, // sum = 99
        })),
      }),
    );

    const res = await owner.send("POST", "/ai/allocate-criteria");
    expect(res.status).toBe(200);
    expect(res.body.config.mode).toBe("ai");
    expect(totalCriteriaPoints(res.body.config.criteria)).toBe(100);
    expect(res.body.config.criteria[0].guidance).toContain("Role & seniority");
  });

  it("requires auth, paid plan, remaining quota, and company profile for AI allocation", async () => {
    expect((await api.send("POST", "/ai/allocate-criteria")).status).toBe(401);
    expect((await owner.send("POST", "/ai/allocate-criteria")).body.error.code).toBe("profile_required");
    // Exhaust the monthly AI scan quota (200 on pro) and verify allocation is refused before calling AI.
    const period = new Date().toISOString().slice(0, 7);
    const now = new Date().toISOString();
    const insert = api.db.sqlite.prepare(
      "INSERT INTO scans (user_id, id, period, status, started_at, result) VALUES (?, ?, ?, 'done', ?, '{}')",
    );
    for (let i = 0; i < 200; i++) insert.run(owner.id, `exhaust-${i}`, period, now);
    const exhausted = await owner.send("POST", "/ai/allocate-criteria");
    expect(exhausted.status).toBe(402);
    expect(exhausted.body.error.code).toBe("scan_limit_reached");
    expect(gpunet).not.toHaveBeenCalled();

    api.db.sqlite.exec("UPDATE users SET plan = 'free'");
    expect((await owner.send("POST", "/ai/allocate-criteria")).body.error.code).toBe("plan_required");
  });

  it("limits AI allocations per hour, also in parallel, apart from company lookups", async () => {
    await owner.send("PUT", "/company-profile", {
      company: "GPU.NET",
      offering: "GPU clusters",
      idealCustomer: "AI startups and ML teams",
    });
    gpunet.mockImplementation(async () =>
      says({ criteria: DEFAULT_SCORING_CRITERIA.map(({ id, name, points }) => ({ id, name, points })) }),
    );
    const replies = await Promise.all(Array.from({ length: 15 }, () => owner.send("POST", "/ai/allocate-criteria")));
    expect(replies.filter(({ status }) => status === 200)).toHaveLength(10);
    const refused = replies.filter(({ status }) => status === 429);
    expect(refused).toHaveLength(5);
    expect(refused[0]!.body.error.code).toBe("rate_limited");
    expect(Number(refused[0]!.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(gpunet).toHaveBeenCalledTimes(10);

    // The limit of the other feature is its own.
    const lookup = await owner.send("POST", "/ai/company-profile", { company: "Acme" });
    expect(lookup.status).not.toBe(429);

    api.db.sqlite.exec("UPDATE company_profile_lookups SET created_at = '2020-01-01T00:00:00.000Z'");
    expect((await owner.send("POST", "/ai/allocate-criteria")).status).toBe(200);
  });

  it("returns 502 on unusable AI allocation output and rejects mismatched data", () => {
    expect(checkAllocatedCriteria("not json", DEFAULT_SCORING_CRITERIA)).toBeNull();
    expect(checkAllocatedCriteria({ criteria: [{ id: "unknown", name: "X", points: 50 }] }, DEFAULT_SCORING_CRITERIA)).toBeNull();
  });

  it("parses and syncs per-criterion breakdown on scored leads", async () => {
    await owner.send("PUT", "/company-profile", {
      company: "GPU.NET",
      offering: "GPU clusters",
      idealCustomer: "AI startups",
    });
    const breakdown = [
      { name: "Role & seniority", score: 22, maxPoints: 25, note: "CTO role" },
      { name: "Company fit", score: 24, maxPoints: 25, note: "Builds AI infrastructure" },
      { name: "Need / intent", score: 16, maxPoints: 20, note: "Scaling GPU nodes" },
      { name: "Geography", score: 8, maxPoints: 10, note: "Bengaluru hub" },
      { name: "Contactability", score: 10, maxPoints: 10, note: "Direct email and phone" },
      { name: "Event relevance", score: 6, maxPoints: 10, note: "Met at AI summit" },
    ];
    gpunet.mockResolvedValueOnce(
      says({
        score: {
          points: 86,
          why: "Strong technical buyer at an AI firm.",
          pitch: "Offer H100 cluster pricing.",
          breakdown,
        },
      }),
    );

    const scored = await owner.send("POST", "/ai/score-lead", {
      id: idOf(40),
      name: "Meera Nair",
      company: "ComputeLab",
      email: "meera@computelab.ai",
      phone: "9999900000",
      website: "computelab.ai",
    });
    expect(scored.status).toBe(200);
    expect(scored.body.score.breakdown).toEqual(breakdown);

    const leadId = idOf(41);
    const created = await owner.send(
      "POST",
      "/leads",
      leadInput(leadId, {
        scoreRating: "hot",
        scorePoints: 86,
        scoreWhy: "Strong fit.",
        scorePitch: "Offer pricing.",
        scoreBreakdown: breakdown,
        scoreProfileHash: scored.body.profileHash,
      }),
    );
    expect(created.status).toBe(201);
    expect(created.body.scoreBreakdown).toEqual(breakdown);
    expect((await owner.send("GET", `/leads/${leadId}`)).body.scoreBreakdown).toEqual(breakdown);
  });
});

describe("message templates matrix API", () => {
  it("returns default matrix, saves edits, validates bodies, and resets", async () => {
    expect((await api.send("GET", "/message-templates")).status).toBe(401);

    const initial = await owner.send("GET", "/message-templates");
    expect(initial.status).toBe(200);
    expect(initial.body.isCustom).toBe(false);
    expect(initial.body.matrix.hot.email.subject).toContain("{{first_name}}");

    const edited = cloneDefaultMessageMatrix();
    edited.hot.whatsapp.body = "Hey {{first_name}}, quick ping after {{event}}!";
    const saved = await owner.send("PUT", "/message-templates", edited);
    expect(saved.status).toBe(200);
    expect(saved.body.isCustom).toBe(true);
    expect((await owner.send("GET", "/message-templates")).body.matrix.hot.whatsapp.body).toBe(
      "Hey {{first_name}}, quick ping after {{event}}!",
    );

    const emptyBody = cloneDefaultMessageMatrix();
    emptyBody.cold.email.body = "   ";
    expect((await owner.send("PUT", "/message-templates", emptyBody)).status).toBe(400);

    const reset = await owner.send("DELETE", "/message-templates");
    expect(reset.status).toBe(200);
    expect(reset.body.isCustom).toBe(false);
    expect(reset.body.matrix).toEqual(cloneDefaultMessageMatrix());
  });
});

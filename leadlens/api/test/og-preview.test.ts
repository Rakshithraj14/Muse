import { describe, expect, it, vi } from "vitest";
import { createApi } from "./helpers";

function givePlan(api: ReturnType<typeof createApi>, userId: string, plan: "free" | "pro" | "team") {
  api.db.sqlite.prepare("UPDATE users SET plan = ? WHERE id = ?").run(plan, userId);
}

describe("OG link previews for /c/:slug", () => {
  it("serves Open Graph and Twitter meta tags for a public card", async () => {
    const api = createApi();
    const user = await api.signIn("asha");
    givePlan(api, user.id, "pro");

    const saved = await user.send("PUT", "/card", {
      slug: "asha-rao",
      visibility: "public",
      hiddenFields: ["phone"],
      leadForm: true,
      name: "Asha Rao",
      title: "Founder",
      company: "Rao Textiles",
      phone: "+91 98450 12345",
      email: "asha@example.com",
      website: "raotextiles.example",
      location: "Surat",
      bio: "Woven fabrics for trade buyers.",
    });
    expect(saved.status).toBe(200);

    const res = await api.send("GET", "/c/asha-rao");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
    const html = new TextDecoder().decode(res.body);
    expect(html).toContain('property="og:title" content="Asha Rao - Rao Textiles"');
    expect(html).toContain('property="og:type" content="profile"');
    expect(html).toContain("Founder at Rao Textiles");
    expect(html).toContain('name="twitter:card" content="summary"');
    expect(html).not.toContain("noindex");
    // Hidden phone must not leak into preview HTML
    expect(html).not.toContain("+91 98450 12345");
  });

  it("adds noindex for unlisted cards and returns 404 for private or missing cards", async () => {
    const api = createApi();
    const user = await api.signIn("dev");
    givePlan(api, user.id, "pro");

    await user.send("PUT", "/card", {
      slug: "unlisted-card",
      visibility: "unlisted",
      hiddenFields: [],
      leadForm: false,
      name: "Dev Patel",
      title: "",
      company: "",
      phone: "",
      email: "",
      website: "",
      location: "",
      bio: "",
    });

    const unlisted = await api.send("GET", "/c/unlisted-card");
    expect(unlisted.status).toBe(200);
    expect(new TextDecoder().decode(unlisted.body)).toContain('<meta name="robots" content="noindex" />');

    await user.send("PUT", "/card", {
      slug: "unlisted-card",
      visibility: "private",
      hiddenFields: [],
      leadForm: false,
      name: "Dev Patel",
      title: "",
      company: "",
      phone: "",
      email: "",
      website: "",
      location: "",
      bio: "",
    });

    const priv = await api.send("GET", "/c/unlisted-card");
    expect(priv.status).toBe(404);
    expect(new TextDecoder().decode(priv.body)).toContain("noindex");

    const missing = await api.send("GET", "/c/no-such-slug");
    expect(missing.status).toBe(404);
  });

  it("escapes HTML special characters in card fields to prevent XSS", async () => {
    const api = createApi();
    const user = await api.signIn("xss");
    givePlan(api, user.id, "pro");

    await user.send("PUT", "/card", {
      slug: "safe-card",
      visibility: "public",
      hiddenFields: [],
      leadForm: false,
      name: '"><script>alert(1)</script>',
      title: "Lead & Ops",
      company: "O'Reilly",
      phone: "",
      email: "",
      website: "",
      location: "",
      bio: '<img src=x onerror="alert(2)">',
    });

    const res = await api.send("GET", "/c/safe-card");
    expect(res.status).toBe(200);
    const html = new TextDecoder().decode(res.body);
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("Lead &amp; Ops");
    expect(html).toContain("O&#39;Reilly");
  });

  it("returns 503 when D1 is unavailable", async () => {
    const api = createApi();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    api.db.outage = new Error("D1_ERROR: network connection lost");
    const res = await api.send("GET", "/c/any-card");
    expect(res.status).toBe(503);
    consoleError.mockRestore();
  });
});

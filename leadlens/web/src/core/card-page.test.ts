import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiClient, ApiError, NetworkError } from "./sync/api-client";
import { newSubmission } from "./card-form";

// The real API on an in-memory database, as in sync/contract.test.ts.
const files = import.meta.glob<any>("../../../api/test/helpers.ts");
const { createApi } = await files["../../../api/test/helpers.ts"]!();

const card = {
  slug: "asha-rao", visibility: "public", hiddenFields: ["phone"], leadForm: true, name: "Asha Rao", title: "Founder",
  company: "Rao Looms", phone: "+91 98450 12345", email: "", website: "", location: "", bio: "",
};
const draft = { name: "Meera", phone: "", email: "meera@northline.in", company: "", note: "" };

let api: any;
let owner: any;
let client: ApiClient;
let loseAnswer = false;

beforeEach(async () => {
  for (const method of ["error", "warn"] as const) vi.spyOn(console, method).mockImplementation(() => {});
  loseAnswer = false;
  api = createApi();
  owner = await api.signIn("asha");
  api.db.sqlite.exec("UPDATE users SET plan = 'pro'");
  await owner.send("PUT", "/card", card);
  client = new ApiClient("https://api.example.com", (async (url: string, init: RequestInit) => {
    const reply = await api.send(init.method, url.replace("https://api.example.com", ""), { body: init.body });
    if (loseAnswer) throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: reply.headers });
  }) as typeof fetch);
});

const leads = async () => (await owner.send("GET", "/leads")).body.items;

describe("the card page against the real API code", () => {
  it("loads a card without its hidden fields", async () => {
    expect(await client.publicCard("asha-rao")).toMatchObject({ name: "Asha Rao", phone: "" });
  });

  it("tells a missing card from a failure", async () => {
    await expect(client.publicCard("nobody")).rejects.toMatchObject({ status: 404 });
    api.db.outage = new Error("D1_ERROR: down");
    const failure = client.publicCard("asha-rao");
    await expect(failure).rejects.toBeInstanceOf(ApiError);
    await expect(failure).rejects.toMatchObject({ status: 503 });
  });

  it("does not take a hotel sign-in page for a card", async () => {
    const portal = new ApiClient("https://api.example.com", async () => new Response("<html>"));
    await expect(portal.publicCard("asha-rao")).rejects.toBeInstanceOf(NetworkError);
  });

  it("makes one lead when the answer is lost and the form is sent again", async () => {
    const submission = newSubmission();
    loseAnswer = true;
    await expect(client.leaveDetails("asha-rao", submission.prepare(draft).details!)).rejects.toBeInstanceOf(NetworkError);
    loseAnswer = false;
    await client.leaveDetails("asha-rao", submission.prepare(draft).details!);
    expect(await leads()).toHaveLength(1);
  });

  it("does not lose a correction made after the answer was lost", async () => {
    const submission = newSubmission();
    loseAnswer = true;
    await client.leaveDetails("asha-rao", submission.prepare(draft).details!).catch(() => {});
    loseAnswer = false;
    await client.leaveDetails("asha-rao", submission.prepare({ ...draft, email: "new@northline.in" }).details!);
    expect((await leads()).map((lead: any) => lead.email)).toContain("new@northline.in");
  });
});

describe("the form", () => {
  it("names each mistake at its field", () => {
    const { details, errors } = newSubmission().prepare({ ...draft, name: " ", email: "" });
    expect(details).toBeNull();
    expect(errors).toEqual({ name: "Enter your name", phone: "Enter a phone number or an email" });
    expect(newSubmission().prepare({ ...draft, email: "meera@" }).errors).toEqual({ email: "Enter a full email address" });
  });
});

import { describe, expect, it, vi } from "vitest";
import { MAX_PHOTO_BYTES } from "../src/media/photos";
import { createApi, idOf, leadInput } from "./helpers";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);

function givePlan(api: ReturnType<typeof createApi>, userId: string, plan: "free" | "pro" | "team") {
  api.db.sqlite.prepare("UPDATE users SET plan = ? WHERE id = ?").run(plan, userId);
}

describe("lead photos (R2)", () => {
  it("uploads, fetches, replaces and deletes JPEG/PNG/WebP photos", async () => {
    const api = createApi();
    const user = await api.signIn("alice");
    givePlan(api, user.id, "pro");
    const leadId = idOf(1);
    expect((await user.send("POST", "/leads", leadInput(leadId))).status).toBe(201);

    const putJpeg = await user.sendRaw("PUT", `/leads/${leadId}/photo`, JPEG, { "Content-Type": "image/jpeg" });
    expect(putJpeg.status).toBe(200);
    expect(putJpeg.body.photoKey).toBe(`leads/${user.id}/${leadId}`);
    expect(putJpeg.body.lead.photoKey).toBe(`leads/${user.id}/${leadId}`);
    expect(putJpeg.body.lead.version).toBe(2);

    const fetched = await user.send("GET", `/leads/${leadId}/photo`);
    expect(fetched.status).toBe(200);
    expect(fetched.headers.get("Content-Type")).toBe("image/jpeg");
    expect(fetched.body).toEqual(JPEG);

    // Replace with PNG
    const putPng = await user.sendRaw("PUT", `/leads/${leadId}/photo`, PNG, { "Content-Type": "image/png" });
    expect(putPng.status).toBe(200);
    expect(putPng.body.lead.version).toBe(3);

    // Replace with WebP
    const putWebp = await user.sendRaw("PUT", `/leads/${leadId}/photo`, WEBP, { "Content-Type": "image/webp" });
    expect(putWebp.status).toBe(200);
    const fetchedWebp = await user.send("GET", `/leads/${leadId}/photo`);
    expect(fetchedWebp.headers.get("Content-Type")).toBe("image/webp");
    expect(fetchedWebp.body).toEqual(WEBP);

    // Delete photo
    const removed = await user.send("DELETE", `/leads/${leadId}/photo`);
    expect(removed.status).toBe(200);
    expect(removed.body.lead.photoKey).toBeNull();
    expect(api.r2.objects.size).toBe(0);

    const missing = await user.send("GET", `/leads/${leadId}/photo`);
    expect(missing.status).toBe(404);
  });

  it("refuses free-plan uploads but still lets downgraded users read and delete", async () => {
    const api = createApi();
    const user = await api.signIn("bob");
    const leadId = idOf(2);
    await user.send("POST", "/leads", leadInput(leadId));

    const blocked = await user.sendRaw("PUT", `/leads/${leadId}/photo`, JPEG, { "Content-Type": "image/jpeg" });
    expect(blocked.status).toBe(402);
    expect(blocked.body.error.code).toBe("plan_required");

    givePlan(api, user.id, "pro");
    expect((await user.sendRaw("PUT", `/leads/${leadId}/photo`, JPEG, { "Content-Type": "image/jpeg" })).status).toBe(200);

    givePlan(api, user.id, "free");
    expect((await user.send("GET", `/leads/${leadId}/photo`)).status).toBe(200);
    expect((await user.send("DELETE", `/leads/${leadId}/photo`)).status).toBe(200);
  });

  it("rejects mismatched magic bytes, unsupported types, empty and oversized uploads", async () => {
    const api = createApi();
    const user = await api.signIn("carol");
    givePlan(api, user.id, "pro");
    const leadId = idOf(3);
    await user.send("POST", "/leads", leadInput(leadId));

    expect(
      (await user.sendRaw("PUT", `/leads/${leadId}/photo`, PNG, { "Content-Type": "image/jpeg" })).status,
    ).toBe(400);
    expect(
      (await user.sendRaw("PUT", `/leads/${leadId}/photo`, JPEG, { "Content-Type": "image/svg+xml" })).status,
    ).toBe(415);
    expect(
      (await user.sendRaw("PUT", `/leads/${leadId}/photo`, new Uint8Array(), { "Content-Type": "image/jpeg" })).status,
    ).toBe(400);
    const tooBig = new Uint8Array(MAX_PHOTO_BYTES + 1);
    tooBig.set(JPEG);
    expect(
      (await user.sendRaw("PUT", `/leads/${leadId}/photo`, tooBig, { "Content-Type": "image/jpeg" })).status,
    ).toBe(413);
    expect(api.r2.putCount).toBe(0);
  });

  it("isolates photos between users", async () => {
    const api = createApi();
    const alice = await api.signIn("alice");
    const mallory = await api.signIn("mallory");
    givePlan(api, alice.id, "pro");
    givePlan(api, mallory.id, "pro");
    const leadId = idOf(4);
    await alice.send("POST", "/leads", leadInput(leadId));
    await alice.sendRaw("PUT", `/leads/${leadId}/photo`, JPEG, { "Content-Type": "image/jpeg" });

    expect((await mallory.send("GET", `/leads/${leadId}/photo`)).status).toBe(404);
    expect((await mallory.sendRaw("PUT", `/leads/${leadId}/photo`, PNG, { "Content-Type": "image/png" })).status).toBe(404);
    expect((await mallory.send("DELETE", `/leads/${leadId}/photo`)).status).toBe(404);
  });

  it("returns 503 when R2 is down and recovers when R2 returns", async () => {
    const api = createApi();
    const user = await api.signIn("dave");
    givePlan(api, user.id, "pro");
    const leadId = idOf(5);
    await user.send("POST", "/leads", leadInput(leadId));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    api.r2.outage = new Error("R2 unavailable");
    const failed = await user.sendRaw("PUT", `/leads/${leadId}/photo`, JPEG, { "Content-Type": "image/jpeg" });
    expect(failed.status).toBe(503);
    expect(failed.body.error.code).toBe("storage_unavailable");

    api.r2.outage = null;
    const recovered = await user.sendRaw("PUT", `/leads/${leadId}/photo`, JPEG, { "Content-Type": "image/jpeg" });
    expect(recovered.status).toBe(200);

    // Fetch outage and recovery
    api.r2.outage = new Error("R2 read timeout");
    expect((await user.send("GET", `/leads/${leadId}/photo`)).status).toBe(503);
    api.r2.outage = null;
    expect((await user.send("GET", `/leads/${leadId}/photo`)).status).toBe(200);

    // Delete logs error when R2 fails but still clears DB pointer cleanly
    api.r2.outage = new Error("R2 delete failed");
    const deleted = await user.send("DELETE", `/leads/${leadId}/photo`);
    expect(deleted.status).toBe(200);
    expect(deleted.body.lead.photoKey).toBeNull();
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("cleans up R2 object if lead is deleted concurrently before DB update", async () => {
    const api = createApi();
    const user = await api.signIn("eve");
    givePlan(api, user.id, "pro");
    const leadId = idOf(6);
    await user.send("POST", "/leads", leadInput(leadId));

    // Delete lead right before the UPDATE statement runs (after R2.put already succeeded)
    api.db.before("UPDATE leads", () => {
      api.db.sqlite.prepare("UPDATE leads SET deleted_at = ? WHERE id = ?").run("2026-12-02T00:00:00.000Z", leadId);
    });

    const res = await user.sendRaw("PUT", `/leads/${leadId}/photo`, JPEG, { "Content-Type": "image/jpeg" });
    expect(res.status).toBe(404);
    expect(api.r2.deleteCount).toBe(1);
    expect(api.r2.objects.size).toBe(0);
  });

  it("returns 404 if DB has a photo_key but R2 object is missing", async () => {
    const api = createApi();
    const user = await api.signIn("frank");
    givePlan(api, user.id, "pro");
    const leadId = idOf(7);
    await user.send("POST", "/leads", leadInput(leadId));
    await user.sendRaw("PUT", `/leads/${leadId}/photo`, JPEG, { "Content-Type": "image/jpeg" });
    api.r2.objects.clear();

    const res = await user.send("GET", `/leads/${leadId}/photo`);
    expect(res.status).toBe(404);
  });

  it("cleans up R2 object if DB update throws during outage", async () => {
    const api = createApi();
    const user = await api.signIn("grace");
    givePlan(api, user.id, "pro");
    const leadId = idOf(8);
    await user.send("POST", "/leads", leadInput(leadId));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const originalPrepare = api.env.DB.prepare.bind(api.env.DB);
    vi.spyOn(api.env.DB, "prepare").mockImplementation((sql: string) => {
      if (sql.trimStart().startsWith("UPDATE leads")) {
        return {
          bind: () => ({
            first: async () => {
              throw new Error("D1_ERROR: network connection lost");
            },
          }),
        } as unknown as D1PreparedStatement;
      }
      return originalPrepare(sql);
    });

    const res = await user.sendRaw("PUT", `/leads/${leadId}/photo`, JPEG, { "Content-Type": "image/jpeg" });
    expect(res.status).toBe(503);
    expect(api.r2.deleteCount).toBe(1);
    expect(api.r2.objects.size).toBe(0);
    consoleError.mockRestore();
  });
});

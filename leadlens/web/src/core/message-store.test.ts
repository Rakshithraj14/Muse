import {
  cloneDefaultMessageMatrix,
  isTemplateEdited,
  renderMessageTemplate,
} from "@leadlens/shared/messages";
import { describe, expect, it } from "vitest";
import { memoryStorage } from "./memory-storage";
import {
  createMessageTemplateStore,
  MESSAGES_STORAGE_KEY,
  renderLeadMatrixMessage,
} from "./message-store";

describe("message matrix store (Hot/Warm/Cold x Email/WhatsApp)", () => {
  it("initializes with all 6 default templates", () => {
    const store = createMessageTemplateStore(memoryStorage());
    const matrix = store.get();
    // Must return a stable snapshot reference for useSyncExternalStore.
    expect(store.get()).toBe(matrix);
    for (const rating of ["hot", "warm", "cold"] as const) {
      for (const channel of ["email", "whatsapp"] as const) {
        expect(matrix[rating][channel].body.length).toBeGreaterThan(10);
        expect(isTemplateEdited(rating, channel, matrix[rating][channel])).toBe(false);
      }
      expect(matrix[rating].email.subject.length).toBeGreaterThan(5);
    }
  });

  it("edits a single cell, persists, resets that cell, and resets all", () => {
    const storage = memoryStorage();
    const store = createMessageTemplateStore(storage);
    expect(
      store.updateCell("hot", "whatsapp", {
        subject: "",
        body: "Ping {{first_name}} about {{company}}!",
      }),
    ).toBe(true);

    const reloaded = createMessageTemplateStore(storage);
    expect(reloaded.get().hot.whatsapp.body).toBe("Ping {{first_name}} about {{company}}!");
    expect(isTemplateEdited("hot", "whatsapp", reloaded.get().hot.whatsapp)).toBe(true);
    expect(isTemplateEdited("warm", "email", reloaded.get().warm.email)).toBe(false);

    // Rejects empty body without overwriting saved template.
    expect(store.updateCell("hot", "whatsapp", { subject: "", body: "   " })).toBe(false);
    expect(store.get().hot.whatsapp.body).toBe("Ping {{first_name}} about {{company}}!");

    store.resetCell("hot", "whatsapp");
    expect(isTemplateEdited("hot", "whatsapp", store.get().hot.whatsapp)).toBe(false);

    store.updateCell("cold", "email", { subject: "Custom", body: "Hello {{first_name}}" });
    store.resetAll();
    expect(store.get()).toEqual(cloneDefaultMessageMatrix());
  });

  it("recovers safely from corrupted JSON in storage", () => {
    const storage = memoryStorage();
    storage.setItem(MESSAGES_STORAGE_KEY, "{corrupt");
    const store = createMessageTemplateStore(storage);
    expect(store.get()).toEqual(cloneDefaultMessageMatrix());
  });
});

describe("template placeholder rendering", () => {
  it("replaces placeholders cleanly and tidies empty optional values", () => {
    const rendered = renderMessageTemplate(
      {
        subject: "Hi {{first_name}} from {{sender_company}}",
        body: "Hello {{name}} at {{company}} ({{event}}).\n\n{{pitch}}\n\nScore: {{score}}",
      },
      {
        first_name: "Meera",
        name: "Dr. Meera Nair",
        company: "Northline",
        event: "TexExpo",
        sender_company: "GPU.NET",
        pitch: "Let's schedule a demo.",
        score: 86,
      },
    );
    expect(rendered.subject).toBe("Hi Meera from GPU.NET");
    expect(rendered.body).toContain("Hello Dr. Meera Nair at Northline (TexExpo).");
    expect(rendered.body).toContain("Let's schedule a demo.");
    expect(rendered.body).toContain("Score: 86");
  });

  it("returns null for unrated leads and renders matched tier template for rated leads", () => {
    const matrix = cloneDefaultMessageMatrix();
    expect(
      renderLeadMatrixMessage(
        matrix,
        { name: "Asha Rao", company: "Rao Looms", scoreRating: null },
        "email",
      ),
    ).toBeNull();

    const hotEmail = renderLeadMatrixMessage(
      matrix,
      {
        name: "Dr. Meera Nair",
        company: "Northline",
        scoreRating: "hot",
        scorePitch: "Offer a pilot cluster.",
        scorePoints: 91,
      },
      "email",
      { eventName: "AI Summit", senderName: "Rakshith", senderCompany: "GPU.NET" },
    );
    expect(hotEmail?.subject).toBe("Next steps after AI Summit, Meera");
    expect(hotEmail?.body).toContain("Offer a pilot cluster.");
    expect(hotEmail?.body).toContain("Rakshith");
  });
});

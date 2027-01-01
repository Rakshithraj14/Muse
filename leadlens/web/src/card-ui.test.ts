import type { Card } from "@leadlens/shared";
import { toPublicCard } from "@leadlens/shared/public-card";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CardProfile } from "./components/CardProfile";
import { previewNote } from "./core/card-note";

// The real API on an in-memory database, as in core/card-page.test.ts.
const files = import.meta.glob<any>("../../api/test/helpers.ts");
const { createApi } = await files["../../api/test/helpers.ts"]!();

const card: Card = {
  slug: "asha-rao", visibility: "public", hiddenFields: [], leadForm: true, name: "Asha Rao", title: "Founder",
  company: "Rao Looms", phone: "+91 98450 12345", email: "asha@raolooms.example", website: "raolooms.example",
  location: "Surat", bio: "Handwoven cotton for hotels.",
};
const url = "https://app.example.com/c/asha-rao";
const render = (props: Parameters<typeof CardProfile>[0]) => renderToStaticMarkup(createElement(CardProfile, props));

describe("the card", () => {
  it.each([
    ["with every detail", []],
    ["with hidden details", ["phone", "website", "bio"]],
  ] as Array<[string, Card["hiddenFields"]]>)("looks the same in the editor and on its page, %s", async (_, hiddenFields) => {
    const api = createApi();
    const owner = await api.signIn("asha");
    api.db.sqlite.exec("UPDATE users SET plan = 'pro'");
    const mine = { ...card, hiddenFields };
    expect((await owner.send("PUT", "/card", mine)).status).toBe(200);
    const { body } = await api.send("GET", "/public/cards/asha-rao");
    expect(render({ card: toPublicCard(mine), url })).toBe(render({ card: body, url }));
  });

  it("leaves no trace of hidden details and does not change the owner's card", () => {
    const mine: Card = { ...card, hiddenFields: ["phone", "email", "website", "location", "company"] };
    const html = render({ card: toPublicCard(mine), url });
    for (const text of ["98450", "tel:", "wa.me", "asha@", "raolooms", "Surat", "Rao Looms", "Email", "Website"]) {
      expect(html).not.toContain(text);
    }
    expect(mine.phone).toBe(card.phone);
  });

  it("offers no QR code before there is a page to open", () => {
    const html = render({ card: toPublicCard(card), url: null });
    expect(html).toContain("ready once the card is saved");
    expect(html).not.toContain("QR code of");
  });

  it("renders the flipping card with brand face, terminal line, TEL/MAIL/IN chips, circuit traces, and big QR back", () => {
    const branded: Card = {
      ...card,
      name: "Rakshith Raj",
      title: "SE",
      company: "GPU.NET",
      phone: "7795356018",
      email: "rakshith@gpu.net",
      website: "gpu.net",
      linkedin: "https://www.linkedin.com/in/rakshith-raj-m-48344b2aa/",
      brandColor: "#ff6a00",
    };
    const html = render({ card: toPublicCard(branded), url });
    expect(html).toContain("visiting-card");
    expect(html).toContain('data-turned="false"');
    expect(html).toContain("visiting-card-back");
    expect(html).toContain("Flip QR");
    expect(html).toContain("Turn back");
    expect(html).toContain("Save image");
    expect(html).toContain("$ gpu.net --connect rakshith");
    expect(html).toContain("TEL");
    expect(html).toContain("MAIL");
    expect(html).toContain("IN");
    expect(html).toContain("rakshith-raj-m-48344b2aa");
    expect(html).toContain("visit our website_");
    expect(html).toContain("Save QR");
    expect(html).toContain("#ff6a00");
  });

  it("hides LinkedIn cleanly when marked hidden", () => {
    const mine: Card = {
      ...card,
      linkedin: "secret-linkedin-id",
      hiddenFields: ["linkedin"],
    };
    const html = render({ card: toPublicCard(mine), url });
    expect(html).not.toContain("secret-linkedin-id");
  });
});

describe("the note above the owner's preview", () => {
  it("does not call a card hidden before that is saved", () => {
    expect(previewNote(card, null)).toContain("Save it");
    expect(previewNote(card, { ...card })).toBe("Anyone can find it.");
    const edited: Card = { ...card, visibility: "private", hiddenFields: ["phone"] };
    expect(previewNote(edited, card)).toContain("Not saved yet");
    expect(previewNote(edited, { ...edited })).toBe("Nobody can open it. 1 detail is hidden.");
  });
});

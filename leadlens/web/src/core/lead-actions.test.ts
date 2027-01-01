import type { Lead } from "@leadlens/shared";
import { describe, expect, it } from "vitest";
import { contactLinks, introMessage, introSubject, personInitials, websiteUrl } from "./lead-actions";

const lead = { name: "Dr. Meera Nair", phone: "98450 12345", email: "meera@northline.example" } as Lead;

describe("introSubject", () => {
  it("mentions the event when provided", () => {
    expect(introSubject("Textile Expo")).toBe("Great meeting you at Textile Expo");
    expect(introSubject("  ")).toBe("Great connecting with you");
    expect(introSubject()).toBe("Great connecting with you");
  });
});

describe("introMessage", () => {
  it("greets by first name and mentions the event", () => {
    expect(introMessage("Dr. Meera Nair", "Textile Expo")).toMatch(/^Hi Meera, .* at Textile Expo\./);
    expect(introMessage("A. Kumar")).toMatch(/^Hi A\. Kumar, it was great meeting you\./);
    expect(introMessage("")).toMatch(/^Hi, /);
  });
});

describe("websiteUrl", () => {
  it("adds the scheme that printed cards leave out", () => {
    expect(websiteUrl(" www.zenith.in ")).toBe("https://www.zenith.in/");
    expect(websiteUrl("zenith.in:8080/team")).toBe("https://zenith.in:8080/team");
    expect(websiteUrl("http://zenith.in")).toBe("http://zenith.in/");
    expect(websiteUrl("HTTPS://Zenith.in")).toBe("https://zenith.in/");
  });

  it.each([
    ["www.services.global.ntt", "https://services.global.ntt/"],
    ["www.services.example.com", "https://services.example.com/"],
    ["HTTP://WWW.Services.Example.com:8080/a?b=www.x.y.z#c", "http://services.example.com:8080/a?b=www.x.y.z#c"],
    ["www.shop.zenith.co.in", "https://shop.zenith.co.in/"],
  ])("drops the www. in front of another subdomain: %s", (text, link) => {
    expect(websiteUrl(text)).toBe(link);
  });

  it.each([
    "www.example.com",
    "www.zenith.co.in",
    "www.zenith.com.au",
    "services.example.com",
    "www2.services.example.com",
    "example.com/www.services.example.com",
  ])("keeps the host of %s", (text) => {
    expect(websiteUrl(text)).toBe(new URL(`https://${text}`).href);
  });

  it.each([
    "",
    "   ",
    "n/a",
    "zenith",
    "javascript:alert(1)",
    "javascript://zenith.in/%0aalert(1)",
    "data:text/html,hi",
    "ftp://zenith.in",
    "meera@zenith.in",
    "https://google.com@evil.example",
    "zenith.in, zenith.com",
  ])("is null for %j", (text) => {
    expect(websiteUrl(text)).toBeNull();
  });
});

describe("contactLinks", () => {
  it("builds each link", () => {
    const links = contactLinks(lead, "R&D #1");
    expect(links.whatsapp).toMatch(/^https:\/\/wa\.me\/919845012345\?text=Hi%20Meera/);
    expect(new URL(links.whatsapp!).searchParams.get("text")).toContain("at R&D #1.");
    expect(links.call).toBe("tel:9845012345");
    expect(links.email).toBe("mailto:meera@northline.example");
  });

  it("dials the first number without its extension", () => {
    expect(contactLinks({ ...lead, phone: "+91 80 4123 4567 ext 12" }).call).toBe("tel:+918041234567");
  });

  it("does not let an address add mail headers", () => {
    const { email } = contactLinks({ ...lead, email: "a@b.example?bcc=x@y.example" });
    expect(email).toBe("mailto:a@b.example%3Fbcc%3Dx@y.example");
  });

  it("leaves out what the lead lacks", () => {
    expect(contactLinks({ ...lead, phone: "", email: "" })).toEqual({ whatsapp: null, call: null, email: null });
    expect(contactLinks({ ...lead, phone: "(415) 555-0100" }).whatsapp).toBeNull();
  });
});

describe("personInitials", () => {
  it.each([
    ["Dr. Meera Lakshmi Nair", "MN"],
    ["A. Kumar", "AK"],
    ["madonna", "M"],
    ["(Asha) Rao", "AR"],
    ["मीरा नायर", "मन"],
    ["***", ""],
    ["", ""],
  ])("turns %j into %j", (name, initials) => expect(personInitials(name)).toBe(initials));
});

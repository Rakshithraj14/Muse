import type { Lead } from "@leadlens/shared";
import { describe, expect, it } from "vitest";
import { EMPTY_FIELDS } from "./lead-fields";
import { parseQrText } from "./qr-contact";
import { toVcard, vcardFileName } from "./vcard";

const lead: Lead = {
  ...EMPTY_FIELDS,
  id: "1",
  name: "Meera Nair",
  phone: "+91 98450 12345",
  email: "meera@northline.example",
  company: "Northline Textiles",
  website: "northline.example",
  createdAt: "2026-12-31T00:00:00.000Z",
  updatedAt: "2026-12-31T00:00:00.000Z",
  workspaceId: null,
  scannedBy: null,
};

describe("toVcard", () => {
  it("writes a complete contact", () => {
    expect(toVcard(lead)).toBe(
      [
        "BEGIN:VCARD",
        "VERSION:3.0",
        "N:Nair;Meera;;;",
        "FN:Meera Nair",
        "ORG:Northline Textiles",
        "TEL;TYPE=CELL:+91 98450 12345",
        "EMAIL;TYPE=INTERNET:meera@northline.example",
        "URL:https://northline.example",
        "END:VCARD",
        "",
      ].join("\r\n"),
    );
  });

  it("links to a website that opens", () => {
    expect(toVcard({ ...lead, website: "www.services.global.ntt" })).toContain("\r\nURL:https://services.global.ntt\r\n");
    expect(toVcard({ ...lead, website: "www.zenith.co.in" })).toContain("\r\nURL:https://www.zenith.co.in\r\n");
  });

  it("falls back to the company when there is no name", () => {
    const card = toVcard({ ...lead, name: "" });
    expect(card).toContain("\r\nN:;;;;\r\nFN:Northline Textiles\r\n");
  });

  it("does not let text add its own properties", () => {
    const card = toVcard({ ...lead, notes: "a, b; c\\d\r\nTEL:999\rEND:VCARD" });
    expect(card).toContain("NOTE:a\\, b\\; c\\\\d\\nTEL:999\\nEND:VCARD\r\n");
    expect(card.match(/^TEL/gm)).toHaveLength(1);
  });

  it("folds long lines at 75 bytes, and they read back the same", () => {
    const notes = "मीरा से मिले, नमूने भेजें। ".repeat(8).trim();
    const card = toVcard({ ...lead, notes });
    for (const line of card.split("\r\n")) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    }
    const { fields, notes: read } = parseQrText(card);
    expect(read).toBe(notes);
    expect(fields).toMatchObject({ name: lead.name, phone: lead.phone, email: lead.email });
  });
});

it("makes safe file names", () => {
  expect(vcardFileName("Dr. Meera / Nair")).toBe("Dr-Meera-Nair.vcf");
  expect(vcardFileName("मीरा")).toBe("मीरा.vcf");
  expect(vcardFileName("...")).toBe("contact.vcf");
});

describe("a visiting card as vCard", () => {
  it("adds the title and place, and leaves out what is hidden", () => {
    const { name, email, company, website } = lead;
    const vcard = toVcard({ name, email, company, website, phone: "", title: "Buyer; Asia", location: "Surat, India" });
    expect(vcard).toContain("TITLE:Buyer\\; Asia\r\n");
    expect(vcard).toContain("ADR;TYPE=WORK:;;Surat\\, India;;;;\r\n");
    expect(vcard).not.toContain("TEL");
  });
});

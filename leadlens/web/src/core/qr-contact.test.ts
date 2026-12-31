import { describe, expect, it } from "vitest";
import { fillBlanks, isFullContact, parseQrText } from "./qr-contact";

describe("parseQrText: vCard", () => {
  it("reads a 3.0 card and prefers the mobile number", () => {
    const text = [
      "BEGIN:VCARD",
      "VERSION:3.0",
      "N:Nair;Meera;;Dr.;",
      "FN:Dr. Meera Nair",
      "ORG:Northline Textiles\\, Ltd.;Buying",
      "TITLE:Buying manager",
      "TEL;TYPE=WORK,FAX:+91 80 1111 1111",
      "TEL;TYPE=WORK,VOICE:+91 80 2222 2222",
      "item1.TEL;TYPE=CELL:+91 98450 12345",
      "EMAIL;TYPE=INTERNET:meera@northline.example",
      "URL:https://www.northline.example/",
      "ADR;TYPE=WORK:;;12 Mill Road;Surat;Gujarat;395002;India",
      "END:VCARD",
    ].join("\r\n");
    expect(parseQrText(text)).toEqual({
      kind: "contact",
      fields: {
        name: "Dr. Meera Nair",
        phone: "+91 98450 12345",
        email: "meera@northline.example",
        company: "Northline Textiles, Ltd.",
        website: "www.northline.example",
      },
      notes:
        "Buying manager\nPhone: +91 80 2222 2222\nAddress: 12 Mill Road, Surat, Gujarat, 395002, India",
    });
  });

  it("reads 2.1 cards with bare types and quoted-printable text", () => {
    const text =
      "BEGIN:VCARD\nVERSION:2.1\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=C3=89mile;Zo=\n=C3=AB\nTEL;CELL:0612345678\nEND:VCARD";
    expect(parseQrText(text).fields).toMatchObject({ name: "Zoë Émile", phone: "0612345678" });
  });

  it("reads 4.0 links for phone and email", () => {
    const text =
      'BEGIN:VCARD\nVERSION:4.0\nFN:Sam Okoro\nTEL;VALUE=uri;TYPE="cell,voice":tel:+44-20-7946-0958\nEMAIL:mailto:sam@harbour.com\nEND:VCARD';
    expect(parseQrText(text).fields).toEqual({
      name: "Sam Okoro",
      phone: "+44-20-7946-0958",
      email: "sam@harbour.com",
      company: "Harbour",
      website: "",
    });
  });

  it("reads only the first person and survives a card that is cut off", () => {
    const one = "BEGIN:VCARD\nFN:Meera\nEND:VCARD\n";
    expect(parseQrText(`${one}BEGIN:VCARD\nFN:Sam\nTEL:12345678\nEND:VCARD`).fields).toMatchObject({
      name: "Meera",
      phone: "",
    });
    expect(parseQrText("BEGIN:VCARD\nFN:Meera\nTE").fields.name).toBe("Meera");
  });
});

describe("parseQrText: other codes", () => {
  it("reads a MECARD, with its escapes", () => {
    const text =
      "MECARD:N:Nair,Meera;TEL:+919845012345;TEL:08022222222;EMAIL:meera@northline.com;URL:https\\://northline.com;NOTE:Stall 12\\; hall B;;";
    expect(parseQrText(text)).toEqual({
      kind: "contact",
      fields: {
        name: "Meera Nair",
        phone: "+919845012345",
        email: "meera@northline.com",
        company: "Northline",
        website: "northline.com",
      },
      notes: "Phone: 08022222222\nStall 12; hall B",
    });
  });

  it("reads a web address, and leaves its path alone", () => {
    expect(parseQrText("https://harbour.example/team/sam?ref=card")).toMatchObject({
      kind: "link",
      fields: { website: "harbour.example/team/sam?ref=card" },
    });
  });

  it("reads phone, WhatsApp and mail links as contacts", () => {
    expect(parseQrText("tel:+919845012345")).toMatchObject({ kind: "contact", fields: { phone: "+919845012345" } });
    expect(parseQrText("https://wa.me/919845012345?text=Hi").fields.phone).toBe("+919845012345");
    expect(parseQrText("mailto:sam%40harbour.example?subject=Hi").fields.email).toBe("sam@harbour.example");
  });

  it("finds details in plain text, and keeps text that has none as notes", () => {
    expect(parseQrText("Meera Nair\nmeera@northline.example")).toMatchObject({
      kind: "text",
      fields: { name: "Meera Nair", email: "meera@northline.example" },
      notes: "",
    });
    expect(parseQrText("ATT-0042-XK")).toMatchObject({ kind: "text", notes: "ATT-0042-XK" });
  });

  it("does not fail on odd input", () => {
    for (const text of ["", "MECARD:", "BEGIN:VCARD", "tel:%", "mailto:%E0%A4%A", "MECARD:N:\\"]) {
      expect(() => parseQrText(text)).not.toThrow();
    }
  });
});

it("fills only blanks from a code", () => {
  const print = { name: "Meera", phone: "", email: "", company: "", website: "" };
  expect(fillBlanks(print, { ...print, name: "Other", website: "a.example" })).toEqual({
    ...print,
    website: "a.example",
  });
});

it("skips the print only for a code with a name and a way to reach them", () => {
  expect(isFullContact(parseQrText("MECARD:N:Nair,Meera;TEL:12345678;;"))).toBe(true);
  expect(isFullContact(parseQrText("MECARD:N:Nair,Meera;;"))).toBe(false);
  expect(isFullContact(parseQrText("tel:+919845012345"))).toBe(false);
  expect(isFullContact(parseQrText("https://harbour.example"))).toBe(false);
});

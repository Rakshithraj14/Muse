import { describe, expect, it } from "vitest";
import type { OcrLine } from "./ocr-lines";
import { parseCardLines, parseCardText } from "./ocr-parse";

describe("parseCardText: full cards", () => {
  it("reads an Indian company card with a landline and a mobile", () => {
    const text = `
ZENITH INFOTECH PVT. LTD.
Priya Sharma
Senior Sales Manager
Tel: 080-4123 4567
Mobile: +91 98450 12345
Email: priya.sharma@zenithinfotech.co.in
www.zenithinfotech.co.in
No. 42, 3rd Floor, MG Road, Bengaluru - 560 001`;
    expect(parseCardText(text)).toEqual({
      name: "Priya Sharma",
      phone: "+91 98450 12345",
      email: "priya.sharma@zenithinfotech.co.in",
      company: "ZENITH INFOTECH PVT. LTD.",
      website: "www.zenithinfotech.co.in",
    });
  });

  it("reads a US card with name and title on one line, and skips the fax", () => {
    const text = `Sarah Chen, VP Engineering
Northwind Systems Inc.
F: (415) 555-0100
T: (415) 555-0142 ext. 204
sarah@northwind.io
https://northwind.io/
500 Howard Street, Suite 300
San Francisco, CA 94105-1234`;
    expect(parseCardText(text)).toEqual({
      name: "Sarah Chen",
      phone: "(415) 555-0142",
      email: "sarah@northwind.io",
      company: "Northwind Systems Inc.",
      website: "northwind.io",
    });
  });

  it("recovers from common OCR noise", () => {
    const text = `~ |
RAHUL VERMA
Founder & CEO
_ Kaveri Foods
M : 98O45 l2345
rahul @ kaverifoods,com
www kaverifoods.com
= .`;
    expect(parseCardText(text)).toEqual({
      name: "RAHUL VERMA",
      phone: "98045 12345",
      email: "rahul@kaverifoods.com",
      company: "Kaveri Foods",
      website: "www.kaverifoods.com",
    });
  });

  it("uses the logo heading as company when only a free mail address is given", () => {
    const text = `BLUE LOTUS
Anita Desai
Interior Designer
anita.desai@gmail.com
+91-99000-11223`;
    expect(parseCardText(text)).toEqual({
      name: "Anita Desai",
      phone: "+91-99000-11223",
      email: "anita.desai@gmail.com",
      company: "BLUE LOTUS",
      website: "",
    });
  });

  it("reads a doctor's card with credentials and a registration number", () => {
    const text = `Dr. Anil Mehta, MBBS, MD
Consultant Cardiologist
Sunrise Hospital
Reg. No. 1234567890
Ph: 022 2645 7788
14 Hill Road, Bandra West, Mumbai 400050
dranilmehta@sunrisehospital.org`;
    expect(parseCardText(text)).toEqual({
      name: "Dr. Anil Mehta",
      phone: "022 2645 7788",
      email: "dranilmehta@sunrisehospital.org",
      company: "Sunrise Hospital",
      website: "",
    });
  });

  it("reads a European card with accents, particles and separators on one line", () => {
    const text = `Müller Maschinenbau GmbH
José van der Berg
Head of Procurement
+49 30 901820 | j.vanderberg@mueller-maschinenbau.de | mueller-maschinenbau.de
Friedrichstraße 12, 10117 Berlin`;
    expect(parseCardText(text)).toEqual({
      name: "José van der Berg",
      phone: "+49 30 901820",
      email: "j.vanderberg@mueller-maschinenbau.de",
      company: "Müller Maschinenbau GmbH",
      website: "mueller-maschinenbau.de",
    });
  });

  it("matches a company to its domain by initials when the name comes last", () => {
    const text = `Imran Khan
Business Development
imran.k@bma.com
971 50 123 4567
Bright Minds Academy
Dubai, UAE`;
    expect(parseCardText(text)).toEqual({
      name: "Imran Khan",
      phone: "971 50 123 4567",
      email: "imran.k@bma.com",
      company: "Bright Minds Academy",
      website: "",
    });
  });

  it("reads explicitly labelled event badge text", () => {
    const text = `Name: Meera Iyer
Company: Orbit
Phone: 9876543210 / 9876500000
Email: meera@orbit.dev`;
    expect(parseCardText(text)).toEqual({
      name: "Meera Iyer",
      phone: "9876543210",
      email: "meera@orbit.dev",
      company: "Orbit",
      website: "",
    });
  });
});

describe("parseCardText: edge cases", () => {
  const empty = { name: "", phone: "", email: "", company: "", website: "" };

  it("returns empty fields for blank or unreadable text", () => {
    expect(parseCardText("")).toEqual(empty);
    expect(parseCardText(" \n | ~ \n -- ")).toEqual(empty);
  });

  it("does not treat postcodes, tax numbers or degrees as contact details", () => {
    const result = parseCardText(`Karthik Rao, B.Tech
GSTIN: 29ABCDE1234F1Z5
Plot 45 560 001`);
    expect(result).toEqual({ ...empty, name: "Karthik Rao" });
  });

  it("ignores social profiles when looking for the website", () => {
    const result = parseCardText("linkedin.com/in/meera\nwww.orbit.dev");
    expect(result.website).toBe("www.orbit.dev");
  });

  it("keeps a surname that is also an address word", () => {
    expect(parseCardText("Grace Park\nProduct Manager\nLumen Labs").name).toBe("Grace Park");
  });

  it("keeps the email and website apart when they share a line", () => {
    const result = parseCardText("lee@acme.com, www.acme.com");
    expect(result.email).toBe("lee@acme.com");
    expect(result.website).toBe("www.acme.com");
  });
});

describe("parseCardText: cautious guesses", () => {
  it("does not take scraps of noise as a name", () => {
    expect(parseCardText("SE I\nmeera@orbit.dev").name).toBe("");
  });

  it("keeps a short name that the role below it confirms", () => {
    expect(parseCardText("Li Wu\nSales Manager\nOrbit Labs").name).toBe("Li Wu");
  });

  it("does not file a short name or a scrap under company", () => {
    expect(parseCardText("Li Wu\nli.wu@acme.com")).toMatchObject({ name: "Li Wu", company: "Acme" });
    expect(parseCardText("SE I\nmeera@gmail.com")).toMatchObject({ name: "", company: "" });
  });

  it("falls back to the email domain when no company is printed", () => {
    expect(parseCardText("Meera Iyer\nmeera@orbit.com").company).toBe("Orbit");
  });

  it("does not make a company from a mail provider or a brand's own ending", () => {
    expect(parseCardText("Meera Iyer\nmeera@gmail.com").company).toBe("");
    expect(parseCardText("Meera Iyer\nmeera@global.acme").company).toBe("");
  });

  it("drops the full stop after Limited but keeps abbreviations", () => {
    expect(parseCardText("Orbit India Private Limited.").company).toBe("Orbit India Private Limited");
    expect(parseCardText("Orbit India Pvt. Ltd.").company).toBe("Orbit India Pvt. Ltd.");
  });
});

describe("parseCardLines", () => {
  const line = (text: string, confidence = 95, height = 20): OcrLine => ({
    words: text.split(" ").map((word) => ({ text: word, confidence, height })),
  });

  it("leaves name and company empty rather than using unsure words", () => {
    const fields = parseCardLines([line("Sao Rene", 40), line("Eas Labs", 45), line("meera@orbit.dev")]);
    expect(fields).toMatchObject({ name: "", company: "", email: "meera@orbit.dev" });
  });

  it("prefers the largest print for the name", () => {
    const lines = [line("Dubai Creek"), line("Meera Iyer", 95, 40), line("Dubai Marina")];
    expect(parseCardLines(lines).name).toBe("Meera Iyer");
  });

  it("does not take a large one-word logo for the name", () => {
    const lines = [line("ZENITH", 95, 40), line("Meera Iyer"), line("+91 98450 12345"), line("info@gmail.com")];
    expect(parseCardLines(lines)).toMatchObject({ name: "Meera Iyer", company: "ZENITH" });
  });

  it("keeps a clear company beside an unsure email", () => {
    const words = [...line("Orbit Labs").words, ...line("meera@gmail.com", 5).words];
    expect(parseCardLines([{ words }]).company).toBe("Orbit Labs");
  });

  it("does not report a company that is only implied by the domain", () => {
    expect(parseCardLines([line("meera@orbit.com")]).company).toBe("");
  });
});

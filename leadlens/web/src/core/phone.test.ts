import { describe, expect, it } from "vitest";
import { dialNumber, samePhone, whatsappNumber } from "./phone";

describe("samePhone", () => {
  it.each([
    ["+91 98450 12345", "9845012345"],
    ["+91 98450 12345", "098450-12345"],
    ["0091 98450 12345", "+91-98450-12345"],
    ["919845012345", "98450 12345"],
    ["+44 (0)20 7946 0958", "020 7946 0958"],
    ["+91 80 4123 4567 ext 12", "080 41234567"],
    ["98450 12345 / 98450 99999", "9845012345"],
  ])("%s and %s are the same", (left, right) => {
    expect(samePhone(left, right)).toBe(true);
    expect(samePhone(right, left)).toBe(true);
  });

  it.each([
    ["", ""],
    ["none", "none"],
    ["+91 98450 12345", "+91 98450 12346"],
    // Ends the same, but both name their country.
    ["+91 98450 12345", "+1 984 501 2345"],
    ["+91 98450 12345", "12345"],
  ])("%s and %s are not", (left, right) => {
    expect(samePhone(left, right)).toBe(false);
  });
});

describe("whatsappNumber", () => {
  it("adds 91 to Indian mobile numbers only", () => {
    expect(whatsappNumber("98450 12345")).toBe("919845012345");
    expect(whatsappNumber("098450 12345")).toBe("919845012345");
    expect(whatsappNumber("+91 98450 12345")).toBe("919845012345");
    expect(whatsappNumber("91 98450 12345")).toBe("919845012345");
  });

  it("keeps other country codes", () => {
    expect(whatsappNumber("+44 (0)20 7946 0958")).toBe("442079460958");
    expect(whatsappNumber("00971 50 123 4567")).toBe("971501234567");
  });

  it("drops the zero that does not belong after a country code", () => {
    expect(whatsappNumber("+91 098450 12345")).toBe("919845012345");
    expect(whatsappNumber("0091 098450 12345")).toBe("919845012345");
    expect(whatsappNumber("+44 020 7946 0958")).toBe("442079460958");
    // In Italy the zero is part of the number.
    expect(whatsappNumber("+39 06 6982 1234")).toBe("390669821234");
  });

  it("gives nothing when the country is unknown", () => {
    expect(whatsappNumber("(415) 555-0100")).toBeNull();
    expect(whatsappNumber("")).toBeNull();
  });
});

describe("dialNumber", () => {
  it.each([
    ["+91 098450 12345", "+919845012345"],
    ["(+91) 98450-12345", "+919845012345"],
    ["0091 98450 12345", "+919845012345"],
    ["+39 06 6982 1234", "+390669821234"],
    ["M: +44 20 7946 0958", "+442079460958"],
    ["Tel. 98450 12345", "9845012345"],
    ["098450 12345", "09845012345"],
    ["none", ""],
    ["+", ""],
  ])("turns %s into %s", (phone, dial) => {
    expect(dialNumber(phone)).toBe(dial);
  });
});

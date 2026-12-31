import { describe, expect, it } from "vitest";
import type { GrayImage } from "./gray-image";
import type { OcrLine } from "./ocr-lines";
import { combineReadings, readCard, scoreLines, type Pass } from "./read-card";

const line = (text: string, confidence = 95): OcrLine => ({
  words: text.split(" ").map((word) => ({ text: word, confidence, height: 20 })),
});
const CARD = [line("Meera Iyer"), line("Sales Manager"), line("+91 98450 12345"), line("meera@orbit.com")];
const NOISE = [line("SE I", 30), line("wn 2 oo", 20)];

/** Flat image with one black corner, which shows how it has been turned. */
function marked(width = 60, height = 100): GrayImage {
  const data = new Uint8ClampedArray(width * height).fill(200);
  for (let y = 0; y < 10; y++) data.fill(0, y * width, y * width + 10);
  return { data, width, height };
}

function corner({ data, width, height }: GrayImage): string {
  const dark = (x: number, y: number) => data[y * width + x]! < 100;
  if (dark(2, 2)) return "top left";
  if (dark(width - 3, 2)) return "top right";
  return dark(2, height - 3) ? "bottom left" : "bottom right";
}

function engine(uprightCorner: string) {
  const passes: Pass[] = [];
  return {
    passes,
    recognize: async (image: GrayImage, pass: Pass) => {
      passes.push(pass);
      return corner(image) === uprightCorner ? CARD : NOISE;
    },
  };
}

describe("readCard", () => {
  it.each([
    ["top left", 0, 2],
    ["top right", 90, 3],
    ["bottom left", 270, 4],
    ["bottom right", 180, 5],
  ])("finds text whose start is at the %s", async (uprightCorner, turn, passCount) => {
    const { passes, recognize } = engine(uprightCorner);
    const reading = await readCard(marked(), recognize);
    expect(reading.turn).toBe(turn);
    expect(reading.fields).toMatchObject({ name: "Meera Iyer", email: "meera@orbit.com" });
    expect(passes).toHaveLength(passCount);
    expect(passes.at(-1)).toBe("full");
  });

  it("returns empty fields for a photo without text", async () => {
    const reading = await readCard(marked(), async () => []);
    expect(Object.values(reading.fields).join("")).toBe("");
  });

  it("goes back to the whole photo when the cut-out area holds no text", async () => {
    const photo: GrayImage = { data: new Uint8ClampedArray(200 * 200).fill(40), width: 200, height: 200 };
    for (let y = 50; y < 125; y++) photo.data.fill(230, y * 200 + 40, y * 200 + 160);
    const reading = await readCard(photo, async ({ width, height }) =>
      width === height ? CARD : NOISE,
    );
    expect(reading.located).toBe(false);
    expect(reading.fields.name).toBe("Meera Iyer");
  });

  it("looks around a cut-out area that has no name", async () => {
    const photo: GrayImage = { data: new Uint8ClampedArray(200 * 200).fill(40), width: 200, height: 200 };
    for (let y = 50; y < 125; y++) photo.data.fill(230, y * 200 + 40, y * 200 + 160);
    const contact = CARD.slice(2);
    const reading = await readCard(photo, async ({ width, height }) =>
      width === height ? [line("Meera Iyer"), line("Orbit Labs Ltd")] : contact,
    );
    expect(reading.fields).toMatchObject({
      name: "Meera Iyer",
      company: "Orbit Labs Ltd",
      email: "meera@orbit.com",
    });
  });

  it("reads a small photo at two clearly different sizes", async () => {
    const edges: number[] = [];
    await readCard(marked(1100, 688), async ({ width }) => {
      edges.push(width);
      return CARD;
    });
    expect(edges).toEqual([800, 1100]);
  });

  it("cuts the card from the full photo, but reads a whole photo at 2000 at most", async () => {
    const photo: GrayImage = { data: new Uint8ClampedArray(3200 * 2400).fill(200), width: 3200, height: 2400 };
    const sizes: string[] = [];
    const recognize = async ({ width, height }: GrayImage) => {
      sizes.push(`${width}x${height}`);
      return CARD;
    };
    const box = { x: 100, y: 100, width: 1100, height: 700 };
    // The third is the look around the card, as CARD has no company.
    expect((await readCard(photo, recognize, box)).located).toBe(true);
    expect((await readCard(photo, recognize, null)).located).toBe(false);
    expect(sizes).toEqual([
      "800x509",
      "1100x700",
      "2000x1500",
      "1100x825",
      "2000x1500",
    ]);
  });

  it("passes on a failure of the engine", async () => {
    const failing = async () => Promise.reject(new Error("engine stopped"));
    await expect(readCard(marked(), failing)).rejects.toThrow("engine stopped");
  });
});

describe("scoreLines", () => {
  it("needs a contact detail for a clear result, however much text there is", () => {
    const prose = Array.from({ length: 20 }, () => line("Quality products since long ago"));
    expect(scoreLines(prose)).toBeLessThan(60);
    expect(scoreLines(CARD)).toBeGreaterThanOrEqual(60);
    expect(scoreLines(NOISE)).toBe(0);
  });
});

describe("combineReadings", () => {
  it("takes each contact detail from the surer reading", () => {
    const full = [line("+21 98450 12345", 88), line("meera@orbit.com", 80)];
    const quick = [line("+91 98450 12345", 95), line("rneera@orbit.com", 40)];
    expect(combineReadings(full, quick).fields).toMatchObject({
      phone: "+91 98450 12345",
      email: "meera@orbit.com",
    });
  });

  it("asks for less confidence when both readings agree", () => {
    const sure = [line("+971 501234567", 60)];
    expect(combineReadings(sure, [line("+971501234567", 2)]).fields.phone).toBe("+971 501234567");
    expect(combineReadings(sure, [line("+971 501234568", 55)]).fields.phone).toBe("");
    expect(combineReadings(sure, []).fields.phone).toBe("");
  });

  it("trusts an unsure website more when the email is on its domain", () => {
    const website = line("www.shop.orbit.com", 60);
    expect(combineReadings([website, line("meera@orbit.com")], []).fields.website).toBe("www.shop.orbit.com");
    expect(combineReadings([website, line("meera@0rbit.com")], []).fields.website).toBe("");
  });

  it("does not swap the mobile for a landline the other reading was surer of", () => {
    const full = [line("Tel: 080 23456789", 85), line("Mobile: 98450 12345", 80)];
    expect(combineReadings(full, [line("Tel: 080 23456789", 90)]).fields.phone).toBe("98450 12345");
  });

  it("never uses one text as both name and company", () => {
    const full = [line("Meera"), line("+91 98450 12345")];
    const { name, company } = combineReadings(full, [line("Meera"), line("meera@gmail.com")]).fields;
    expect([name, company]).toEqual(["Meera", ""]);
  });

  it("leaves out a detail both readings are very unsure of", () => {
    const unsure = [line("+971 501234567", 35)];
    expect(combineReadings(unsure, unsure).fields.phone).toBe("");
  });

  it("uses the domain for the company only when neither reading has one", () => {
    const contact = line("meera@orbit.com");
    expect(combineReadings([contact], [contact]).fields.company).toBe("Orbit");
    expect(combineReadings([contact], [contact, line("Orbit Labs Ltd")]).fields.company).toBe("Orbit Labs Ltd");
  });

  it("does not fill name or company with high-confidence QR/texture noise", () => {
    const noisy = [line("XKCD QRXZ"), line("Zqxjkvbn"), line("meera@gmail.com")];
    const reading = combineReadings(noisy, noisy);
    expect(reading.fields).toMatchObject({
      name: "",
      company: "",
      email: "meera@gmail.com",
    });
  });
});

describe("scoreLines: noise", () => {
  it("scores high-confidence QR and texture noise at 0", () => {
    expect(scoreLines([line("XKCD QRXZ"), line("Zqxjkvbn"), line("mmmmmm"), line("12#AB 45CD")])).toBe(0);
  });
});

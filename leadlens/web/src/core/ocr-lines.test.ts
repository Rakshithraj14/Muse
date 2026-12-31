import { describe, expect, it } from "vitest";
import { confidenceIn, dropNoise, linesFromBlocks, type OcrLine } from "./ocr-lines";

const line = (...words: Array<[string, number]>): OcrLine => ({
  words: words.map(([text, confidence]) => ({ text, confidence, height: 20 })),
});
const textOf = (lines: OcrLine[]) => lines.map(({ words }) => words.map((w) => w.text).join(" "));

describe("linesFromBlocks", () => {
  it("flattens blocks and handles a page without any", () => {
    const bbox = { x0: 0, y0: 5, x1: 90, y1: 25 };
    const words = [{ text: "Meera", confidence: 90, bbox }];
    expect(linesFromBlocks([{ paragraphs: [{ lines: [{ words }] }] }])).toEqual([
      { words: [{ text: "Meera", confidence: 90, height: 20 }] },
    ]);
    expect(linesFromBlocks(null)).toEqual([]);
  });

  it("splits a line where a wide gap separates two columns", () => {
    const word = (text: string, x0: number, x1: number) => ({
      text,
      confidence: 90,
      bbox: { x0, y0: 0, x1, y1: 20 },
    });
    const words = [word("Meera", 0, 60), word("Iyer", 70, 110), word("Orbit", 300, 360)];
    expect(textOf(linesFromBlocks([{ paragraphs: [{ lines: [{ words }] }] }]))).toEqual([
      "Meera Iyer",
      "Orbit",
    ]);
  });
});

describe("linesFromBlocks: columns", () => {
  const read = (...words: Array<[text: string, x0: number, x1: number, height?: number]>) =>
    textOf(
      linesFromBlocks([
        {
          paragraphs: [
            {
              lines: [
                {
                  words: words.map(([text, x0, x1, height = 20]) => ({
                    text,
                    confidence: 90,
                    bbox: { x0, y0: 0, x1, y1: height },
                  })),
                },
              ],
            },
          ],
        },
      ]),
    );

  it("does not split at a dash, which is only a few pixels tall", () => {
    expect(read(["080", 0, 40], ["-", 50, 58, 3], ["2345", 68, 110], ["6789", 120, 160])).toEqual([
      "080 - 2345 6789",
    ]);
  });

  it("keeps a label with its number across a wide gap", () => {
    expect(read(["Fax:", 0, 40], ["080", 200, 240])).toEqual(["Fax: 080"]);
  });
});

describe("dropNoise", () => {
  it("trims noise from line ends and drops lines of noise", () => {
    const lines = [line(["~", 80], ["Meera", 95], ["Iyer", 94], ["ee", 26]), line(["Rs", 30], ["=", 75])];
    expect(textOf(dropNoise(lines))).toEqual(["Meera Iyer"]);
  });

  it("keeps an unsure word that may belong to a name or number", () => {
    const lines = [line(["Meera", 95], ["Iyer", 45]), line(["+91", 95], ["80", 95], ["678O", 30])];
    expect(textOf(dropNoise(lines))).toEqual(["Meera Iyer", "+91 80 678O"]);
  });

  it("keeps contact details that Tesseract is unsure of", () => {
    const lines = [line(["+971", 2], ["501234567", 2]), line(["meera@orbit.dev", 18], ["=", 60])];
    expect(textOf(dropNoise(lines))).toEqual(["+971 501234567", "meera@orbit.dev"]);
  });
});

describe("confidenceIn", () => {
  it("is that of the least certain word used, ignoring the rest of the line", () => {
    const lines = [line(["Mobile:", 30], ["+91", 88], ["98450", 95], ["Tel:", 10])];
    expect(confidenceIn("+91 98450", lines)).toBe(88);
  });

  it("matches text the parser has corrected", () => {
    expect(confidenceIn("98045 12345", [line(["98O45", 70], ["l2345", 60])])).toBe(60);
  });

  it("matches a 1 that was read as a bar", () => {
    expect(confidenceIn("98145 12345", [line(["98|45", 90], ["12345", 90])])).toBe(90);
  });

  it("is 0 for text that is not there", () => {
    expect(confidenceIn("Orbit", [line(["Meera", 95])])).toBe(0);
    expect(confidenceIn("", [line(["Meera", 95])])).toBe(0);
  });
});

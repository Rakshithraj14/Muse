import { describe, expect, it } from "vitest";
import { cardSize, enhanceGray, findLevels, ocrSize, stretch } from "./preprocess";

function histogramOf(counts: Record<number, number>): Uint32Array {
  const histogram = new Uint32Array(256);
  for (const [value, count] of Object.entries(counts)) histogram[Number(value)] = count;
  return histogram;
}

describe("ocrSize", () => {
  it("enlarges small crops to the reading width", () => {
    expect(ocrSize({ width: 500, height: 300 })).toEqual({ width: 1000, height: 600 });
  });

  it("limits how far tiny crops are enlarged", () => {
    expect(ocrSize({ width: 100, height: 60 })).toEqual({ width: 300, height: 180 });
  });

  it("keeps larger images as they are", () => {
    expect(ocrSize({ width: 1728, height: 1080 })).toEqual({ width: 1728, height: 1080 });
  });
});

describe("cardSize", () => {
  it("scales the long edge up or down to the reading size", () => {
    expect(cardSize({ width: 550, height: 330 }, "full")).toEqual({ width: 1100, height: 660 });
    expect(cardSize({ width: 960, height: 1600 }, "orient")).toEqual({ width: 480, height: 800 });
  });

  it("limits how far tiny cards are enlarged", () => {
    expect(cardSize({ width: 100, height: 60 }, "full")).toEqual({ width: 300, height: 180 });
  });
});

describe("findLevels", () => {
  it("finds the darkest and brightest values", () => {
    expect(findLevels(histogramOf({ 60: 500, 200: 500 }))).toEqual({ black: 60, white: 200 });
  });

  it("ignores a few extreme pixels", () => {
    const histogram = histogramOf({ 0: 5, 60: 500, 200: 490, 255: 5 });
    expect(findLevels(histogram)).toEqual({ black: 60, white: 200 });
  });

  it("leaves blank and empty images alone", () => {
    const unchanged = { black: 0, white: 255 };
    expect(findLevels(histogramOf({ 128: 1000 }))).toEqual(unchanged);
    expect(findLevels(histogramOf({ 120: 500, 130: 500 }))).toEqual(unchanged);
    expect(findLevels(histogramOf({}))).toEqual(unchanged);
  });
});

describe("stretch", () => {
  it("maps the levels to black and white and clips the rest", () => {
    const levels = { black: 50, white: 150 };
    expect([20, 50, 100, 150, 220].map((value) => stretch(value, levels))).toEqual([
      0, 0, 128, 255, 255,
    ]);
  });
});

describe("enhanceGray", () => {
  it("gives faint print full contrast", () => {
    const image = { data: new Uint8ClampedArray([100, 180, 140]), width: 3, height: 1 };
    expect([...enhanceGray(image).data]).toEqual([0, 255, 128]);
  });
});

import { describe, expect, it } from "vitest";
import {
  adaptiveCropRatio,
  BADGE_RATIO,
  CARD_RATIO,
  centredCardRect,
  DEFAULT_CROP_SCALE,
  detectOrientation,
  flipOrientation,
  moveRect,
  ratioForOrientation,
  scaleRect,
  startingFrame,
  toPixels,
} from "./crop";

const landscape = { width: 1920, height: 1080 };
const portrait = { width: 1080, height: 1920 };

describe("centredCardRect", () => {
  it("is limited by the width of a portrait image", () => {
    expect(centredCardRect(portrait, 1)).toEqual({ x: 0, y: 622.5, width: 1080, height: 675 });
  });

  it("is limited by the height of a landscape image", () => {
    expect(centredCardRect(landscape, 1)).toEqual({ x: 96, y: 0, width: 1728, height: 1080 });
  });

  it("keeps the card shape and leaves a margin by default", () => {
    const rect = centredCardRect(portrait);
    expect(rect.width / rect.height).toBeCloseTo(CARD_RATIO);
    expect(rect.x).toBeGreaterThan(0);
    expect(rect.x * 2 + rect.width).toBeCloseTo(portrait.width);
  });
});

describe("badge frame", () => {
  it("is upright and stays so when resized", () => {
    const rect = centredCardRect(landscape, 1, BADGE_RATIO);
    expect(rect.height).toBeCloseTo(1080);
    expect(rect.width / rect.height).toBeCloseTo(BADGE_RATIO);
    const half = scaleRect(rect, 0.5, landscape, BADGE_RATIO);
    expect(half.width / half.height).toBeCloseTo(BADGE_RATIO);
    expect(half.height).toBeCloseTo(540);
  });
});

describe("orientation detection", () => {
  it("detects landscape for wide or square images and portrait for tall images", () => {
    expect(detectOrientation(landscape)).toBe("landscape");
    expect(detectOrientation({ width: 1000, height: 1000 })).toBe("landscape");
    expect(detectOrientation(portrait)).toBe("portrait");
  });

  it("picks card ratio for landscape and badge ratio for portrait", () => {
    expect(adaptiveCropRatio(landscape)).toBe(CARD_RATIO);
    expect(adaptiveCropRatio(portrait)).toBe(BADGE_RATIO);
    expect(ratioForOrientation("landscape")).toBe(CARD_RATIO);
    expect(ratioForOrientation("portrait")).toBe(BADGE_RATIO);
  });

  it("flips between landscape and portrait", () => {
    expect(flipOrientation("landscape")).toBe("portrait");
    expect(flipOrientation("portrait")).toBe("landscape");
  });
});

describe("moveRect", () => {
  const rect = { x: 100, y: 100, width: 800, height: 500 };

  it("moves by the given distance", () => {
    expect(moveRect(rect, 20, -30, portrait)).toEqual({ ...rect, x: 120, y: 70 });
  });

  it("stops at every edge", () => {
    expect(moveRect(rect, -999, -999, portrait)).toEqual({ ...rect, x: 0, y: 0 });
    expect(moveRect(rect, 9999, 9999, portrait)).toEqual({ ...rect, x: 280, y: 1420 });
  });
});

describe("scaleRect", () => {
  it("keeps the centre when there is room", () => {
    const small = scaleRect(centredCardRect(portrait, 1), 0.5, portrait);
    expect(small).toEqual({ x: 270, y: 791.25, width: 540, height: 337.5 });
  });

  it("moves back inside when growing next to an edge", () => {
    const corner = moveRect(centredCardRect(portrait, 0.5), 9999, 9999, portrait);
    const full = scaleRect(corner, 1, portrait);
    expect(full).toEqual({ x: 0, y: 1245, width: 1080, height: 675 });
  });
});

describe("toPixels", () => {
  it("rounds without going past the image", () => {
    const image = { width: 101, height: 101 };
    expect(toPixels({ x: 50.5, y: 0.4, width: 50.5, height: 20.6 }, image)).toEqual({
      x: 51,
      y: 0,
      width: 50,
      height: 21,
    });
  });

  it("keeps at least one pixel", () => {
    const image = { width: 1, height: 1 };
    expect(toPixels({ x: 0.9, y: 0, width: 0.1, height: 0.1 }, image)).toEqual({
      x: 0,
      y: 0,
      width: 1,
      height: 1,
    });
  });
});

describe("startingFrame", () => {
  it("goes around the card, even when it is off centre and nearly as wide as the photo", () => {
    const card = { x: 27, y: 300, width: 1080, height: 650 };
    const { orientation, rect } = startingFrame({ width: 1176, height: 1568 }, card);
    expect(orientation).toBe("landscape");
    expect(rect.x).toBeLessThanOrEqual(card.x);
    expect(rect.y).toBeLessThanOrEqual(card.y);
    expect(rect.x + rect.width).toBeGreaterThanOrEqual(card.x + card.width);
    expect(rect.y + rect.height).toBeGreaterThanOrEqual(card.y + card.height);
  });

  it("is in the middle when no card was found", () => {
    const image = { width: 720, height: 1280 };
    expect(startingFrame(image, null)).toEqual({
      orientation: "portrait",
      scale: DEFAULT_CROP_SCALE,
      rect: centredCardRect(image, DEFAULT_CROP_SCALE, BADGE_RATIO),
    });
  });
});

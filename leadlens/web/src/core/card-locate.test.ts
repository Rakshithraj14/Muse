import { describe, expect, it } from "vitest";
import { locateCard } from "./card-locate";
import type { Rect } from "./crop";
import type { GrayImage } from "./gray-image";

function photo(width: number, height: number, background: number, ...areas: Array<Rect & { value: number }>): GrayImage {
  const data = new Uint8ClampedArray(width * height).fill(background);
  for (const { x, y, width: w, height: h, value } of areas) {
    for (let row = y; row < y + h; row++) data.fill(value, row * width + x, row * width + x + w);
  }
  return { data, width, height };
}

describe("locateCard", () => {
  const card = { x: 150, y: 200, width: 500, height: 800, value: 230 };

  it("finds a sideways card and ignores a second one at the edge", () => {
    const print = { x: 300, y: 300, width: 40, height: 500, value: 20 };
    const other = { x: 100, y: 1200, width: 700, height: 80, value: 230 };
    const box = locateCard(photo(800, 1280, 60, card, print, other))!;
    expect(Math.abs(box.x - card.x)).toBeLessThan(20);
    expect(Math.abs(box.y - card.y)).toBeLessThan(20);
    expect(Math.abs(box.width - card.width)).toBeLessThan(40);
    expect(Math.abs(box.height - card.height)).toBeLessThan(40);
  });

  it("finds a card held far from the camera", () => {
    const far = { x: 500, y: 700, width: 550, height: 340, value: 230 };
    const box = locateCard(photo(1500, 2000, 60, far))!;
    expect(Math.abs(box.x - far.x)).toBeLessThan(25);
    expect(Math.abs(box.width - far.width)).toBeLessThan(50);
  });

  it("finds a white card on a table that is itself lighter than the floor", () => {
    const table = { x: 0, y: 200, width: 800, height: 1080, value: 110 };
    const box = locateCard(photo(800, 1280, 20, table, { ...card, y: 300, height: 760 }))!;
    expect(Math.abs(box.x - card.x)).toBeLessThan(20);
    expect(Math.abs(box.width - card.width)).toBeLessThan(40);
  });

  it("keeps the whole image when nothing stands out", () => {
    expect(locateCard(photo(800, 500, 200))).toBeNull();
    expect(locateCard(photo(800, 1280, 200, card))).toBeNull();
  });

  it("does not take the table around a dark card for the card", () => {
    const dark = { x: 500, y: 450, width: 1000, height: 600, value: 30 };
    expect(locateCard(photo(2000, 1500, 220, dark))).toBeNull();
  });

  it("does not cut a tightly cropped two-tone card in half", () => {
    const light = { x: 550, y: 0, width: 450, height: 625, value: 235 };
    expect(locateCard(photo(1000, 625, 40, light))).toBeNull();
  });

  it("does not take a light panel or a small label for the card", () => {
    const panel = { x: 0, y: 0, width: 800, height: 150, value: 240 };
    const label = { x: 100, y: 100, width: 160, height: 100, value: 240 };
    expect(locateCard(photo(800, 500, 40, panel))).toBeNull();
    expect(locateCard(photo(800, 1280, 40, label))).toBeNull();
  });
});

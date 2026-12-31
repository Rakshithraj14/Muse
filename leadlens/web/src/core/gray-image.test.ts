import { describe, expect, it } from "vitest";
import {
  cropGray,
  luminance,
  resizeGray,
  rotateGray,
  sharpness,
  toGray,
  toRgba,
  type GrayImage,
  type Turn,
} from "./gray-image";

const image = (width: number, ...values: number[]) => ({
  data: new Uint8ClampedArray(values),
  width,
  height: values.length / width,
});

describe("luminance", () => {
  it("keeps grays and weighs green above red above blue", () => {
    expect(luminance(90, 90, 90)).toBe(90);
    expect([luminance(255, 0, 0), luminance(0, 255, 0), luminance(0, 0, 255)]).toEqual([
      76, 150, 29,
    ]);
  });
});

describe("toGray and toRgba", () => {
  it("convert to one byte per pixel and back", () => {
    const gray = toGray([90, 90, 90, 255, 255, 0, 0, 255], { width: 2, height: 1 });
    expect(gray).toEqual(image(2, 90, 76));
    expect([...toRgba(gray)]).toEqual([90, 90, 90, 255, 76, 76, 76, 255]);
  });
});

describe("cropGray", () => {
  it("cuts out a region", () => {
    const source = image(3, 1, 2, 3, 4, 5, 6, 7, 8, 9);
    expect(cropGray(source, { x: 1, y: 1, width: 2, height: 2 })).toEqual(image(2, 5, 6, 8, 9));
  });
});

describe("rotateGray", () => {
  const source = image(3, 1, 2, 3, 4, 5, 6);

  it("turns clockwise", () => {
    expect(rotateGray(source, 90)).toEqual(image(2, 4, 1, 5, 2, 6, 3));
    expect(rotateGray(source, 180)).toEqual(image(3, 6, 5, 4, 3, 2, 1));
    expect(rotateGray(source, 270)).toEqual(image(2, 3, 6, 2, 5, 1, 4));
  });

  it("returns to the start after a full circle", () => {
    for (const [turn, back] of [[90, 270], [180, 180], [270, 90]] as Array<[Turn, Turn]>) {
      expect(rotateGray(rotateGray(source, turn), back)).toEqual(source);
    }
  });
});

describe("resizeGray", () => {
  it("keeps flat areas flat at any size", () => {
    const flat = image(4, ...Array<number>(16).fill(77));
    expect(resizeGray(flat, { width: 9, height: 7 })).toEqual(image(9, ...Array<number>(63).fill(77)));
    expect(resizeGray(flat, { width: 1, height: 2 })).toEqual(image(1, 77, 77));
  });

  it("averages when shrinking, so a thin line does not vanish", () => {
    const { data } = resizeGray(image(8, 255, 255, 255, 0, 255, 255, 255, 255), { width: 2, height: 1 });
    expect(Math.min(...data)).toBeLessThan(230);
  });
});

describe("sharpness", () => {
  const edges = (values: number[]): GrayImage => ({
    data: Uint8ClampedArray.from({ length: 80 }, (_, i) => values[i % 8]!),
    width: 8,
    height: 10,
  });

  it("scores a crisp edge above the same edge blurred, and a flat image zero", () => {
    const crisp = sharpness(edges([0, 0, 0, 0, 255, 255, 255, 255]));
    const blurred = sharpness(edges([0, 0, 50, 100, 150, 200, 255, 255]));
    expect(crisp).toBeGreaterThan(blurred);
    expect(sharpness(edges(Array(8).fill(90)))).toBe(0);
    expect(sharpness({ data: new Uint8ClampedArray(1), width: 1, height: 1 })).toBe(0);
  });
});

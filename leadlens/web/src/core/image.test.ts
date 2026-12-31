import { describe, expect, it, vi } from "vitest";
import { encodeThumbnail, fitWithin, MAX_THUMBNAIL_LENGTH } from "./image";

const photo = { width: 1920, height: 1080 };
const dataUrl = (length: number) => "data:image/jpeg;base64,".padEnd(length, "A");

describe("fitWithin", () => {
  it("scales the longer edge down and keeps the proportions", () => {
    expect(fitWithin(photo, 960)).toEqual({ width: 960, height: 540 });
    expect(fitWithin({ width: 1080, height: 1920 }, 960)).toEqual({ width: 540, height: 960 });
  });

  it("does not enlarge small images", () => {
    expect(fitWithin({ width: 100, height: 50 }, 960)).toEqual({ width: 100, height: 50 });
  });

  it("keeps at least one pixel on very thin images", () => {
    expect(fitWithin({ width: 10_000, height: 1 }, 100)).toEqual({ width: 100, height: 1 });
  });
});

describe("encodeThumbnail", () => {
  it("uses the first attempt when it fits exactly", () => {
    const encode = vi.fn(() => dataUrl(MAX_THUMBNAIL_LENGTH));
    expect(encodeThumbnail(photo, encode)).toHaveLength(MAX_THUMBNAIL_LENGTH);
    expect(encode).toHaveBeenCalledTimes(1);
  });

  it("lowers size and quality until the result fits", () => {
    const encode = vi.fn((size: { width: number }) => dataUrl(size.width * 100));
    expect(encodeThumbnail(photo, encode, 28_000)).toHaveLength(28_000);
    expect(encode).toHaveBeenCalledTimes(3);
  });

  it("gives up when nothing fits or the canvas cannot be encoded", () => {
    expect(encodeThumbnail(photo, () => dataUrl(MAX_THUMBNAIL_LENGTH + 1))).toBeUndefined();
    expect(encodeThumbnail(photo, () => "data:,")).toBeUndefined();
  });
});

import { decodeQR } from "qr/decode.js";
import { describe, expect, it } from "vitest";
import { cardSlug, cardUrl } from "./card-link";
import { qrShape } from "./qr-shape";

describe("cardSlug", () => {
  it.each([
    ["/c/asha-rao", "asha-rao"],
    ["/c/Asha-Rao/", "asha-rao"],
    ["/", null],
    ["/c", null],
    ["/c/", null],
    ["/c/asha/leads", null],
    ["/cards/asha", null],
  ])("%s", (path, slug) => expect(cardSlug(path)).toBe(slug));
});

/** Draws the path as pixels, as a browser would. */
function draw({ size, path }: ReturnType<typeof qrShape>, scale: number) {
  const width = size * scale;
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  for (const [, x, y, length] of path.matchAll(/M(\d+) (\d+)h(\d+)/g)) {
    for (let py = Number(y) * scale; py < (Number(y) + 1) * scale; py++) {
      for (let px = Number(x) * scale; px < (Number(x) + Number(length)) * scale; px++) {
        data.fill(0, (py * width + px) * 4, (py * width + px) * 4 + 3);
      }
    }
  }
  return { width, height: width, data };
}

describe("qrShape", () => {
  it.each(["asha-rao", "a-much-longer-address-that-somebody-may-choose-for-their-card"])(
    "can be read back: %s",
    (slug) => {
      const url = cardUrl("https://app.example.com", slug);
      expect(decodeQR(draw(qrShape(url), 6))).toBe(url);
    },
  );
});

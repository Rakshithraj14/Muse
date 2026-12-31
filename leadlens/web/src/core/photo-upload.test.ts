import { describe, expect, it } from "vitest";
import { dataUrlToBase64, dataUrlToBytes } from "./photo-upload";

describe("photo-upload helpers", () => {
  it("decodes a valid JPEG data URL into bytes and base64", () => {
    const url = "data:image/jpeg;base64,/9j/4A==";
    const decoded = dataUrlToBytes(url);
    expect(decoded?.mimeType).toBe("image/jpeg");
    expect(decoded?.bytes).toEqual(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]));

    const b64 = dataUrlToBase64(url);
    expect(b64).toEqual({ mimeType: "image/jpeg", data: "/9j/4A==" });
  });

  it("rejects non-image or malformed data URLs", () => {
    expect(dataUrlToBytes("data:image/svg+xml;base64,PHN2Zz4=")).toBeNull();
    expect(dataUrlToBytes("not-a-data-url")).toBeNull();
    expect(dataUrlToBase64("data:text/plain;base64,aGVsbG8=")).toBeNull();
  });
});

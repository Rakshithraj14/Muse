import { describe, expect, it } from "vitest";
import { describeProgress, PREPARING } from "./ocr-progress";

describe("describeProgress", () => {
  it("shows setup steps without a percentage", () => {
    expect(describeProgress("loading language traineddata", 1)).toEqual(PREPARING);
  });

  it("reports reading progress between 0 and 1", () => {
    expect(describeProgress("recognizing text", 0.4).value).toBe(0.4);
    expect(describeProgress("recognizing text", 1.2).value).toBe(1);
  });
});

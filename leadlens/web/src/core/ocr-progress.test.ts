import { describe, expect, it } from "vitest";
import { describeProgress, ORIENTING, PREPARING } from "./ocr-progress";

describe("describeProgress", () => {
  it("shows setup steps without a percentage", () => {
    expect(describeProgress("loading language traineddata", 1, "full")).toEqual(PREPARING);
  });

  it("reports reading progress between 0 and 1", () => {
    expect(describeProgress("recognizing text", 0.4, "full").value).toBe(0.4);
    expect(describeProgress("recognizing text", 1.2, "full").value).toBe(1);
  });

  it("shows no percentage while trying which way up the card is", () => {
    expect(describeProgress("recognizing text", 0.4, "orient")).toEqual(ORIENTING);
  });
});

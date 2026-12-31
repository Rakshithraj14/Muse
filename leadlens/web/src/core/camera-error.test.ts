import { describe, expect, it } from "vitest";
import { cameraErrorMessage } from "./camera-error";

describe("cameraErrorMessage", () => {
  it("tells a denied permission, a missing camera and a busy camera apart", () => {
    expect(cameraErrorMessage("NotAllowedError")).toMatch(/blocked/);
    expect(cameraErrorMessage("NotFoundError")).toMatch(/No camera/);
    expect(cameraErrorMessage("NotReadableError")).toMatch(/other apps/);
    expect(cameraErrorMessage("InsecureContextError")).toMatch(/HTTPS/);
  });

  it("has a fallback for unknown errors", () => {
    expect(cameraErrorMessage("SomethingNew")).toMatch(/could not be opened/);
  });
});

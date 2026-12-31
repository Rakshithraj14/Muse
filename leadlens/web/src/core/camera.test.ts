import { describe, expect, it, vi } from "vitest";
import { focusContinuously, openSharpestStream, takeStill, type StillCamera } from "./camera";

const stream = {} as MediaStream;
const failure = (name: string) => new DOMException("", name);

describe("openSharpestStream", () => {
  it("asks for the rear camera at more than full HD", async () => {
    const getUserMedia = vi.fn(async (_: MediaStreamConstraints) => stream);
    expect(await openSharpestStream(getUserMedia)).toBe(stream);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getUserMedia.mock.calls[0]![0].video).toEqual({
      facingMode: { ideal: "environment" },
      width: { ideal: 4096 },
      height: { ideal: 4096 },
    });
  });

  it("tries a smaller picture when the camera cannot start at the largest", async () => {
    const getUserMedia = vi
      .fn(async (_: MediaStreamConstraints) => stream)
      .mockRejectedValueOnce(failure("NotReadableError"));
    expect(await openSharpestStream(getUserMedia)).toBe(stream);
    expect(getUserMedia.mock.calls[1]![0].video).toMatchObject({ width: { ideal: 1920 } });
  });

  it("does not ask again after a refusal, and reports a camera that never starts", async () => {
    const refused = vi.fn().mockRejectedValue(failure("NotAllowedError"));
    await expect(openSharpestStream(refused)).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(refused).toHaveBeenCalledTimes(1);

    const busy = vi.fn().mockRejectedValue(failure("NotReadableError"));
    await expect(openSharpestStream(busy)).rejects.toMatchObject({ name: "NotReadableError" });
    expect(busy).toHaveBeenCalledTimes(2);
  });
});

describe("focusContinuously", () => {
  const track = (focusMode: string[] | undefined, applyConstraints = vi.fn(async () => {})) =>
    ({ getCapabilities: () => ({ focusMode }), applyConstraints }) as unknown as MediaStreamTrack;

  it("turns on continuous focus only where the camera has it", async () => {
    const able = track(["manual", "continuous"]);
    await focusContinuously(able);
    expect(able.applyConstraints).toHaveBeenCalledWith({ advanced: [{ focusMode: "continuous" }] });

    const fixed = track(undefined);
    await focusContinuously(fixed);
    expect(fixed.applyConstraints).not.toHaveBeenCalled();
  });

  it("ignores a refusal and browsers without getCapabilities", async () => {
    const refusing = track(["continuous"], vi.fn().mockRejectedValue(failure("OverconstrainedError")));
    await expect(focusContinuously(refusing)).resolves.toBeUndefined();
    await expect(focusContinuously({} as MediaStreamTrack)).resolves.toBeUndefined();
  });
});

describe("takeStill", () => {
  const photo = new Blob(["jpeg"]);
  const camera = (parts: Partial<StillCamera> = {}) => ({
    getPhotoCapabilities: vi.fn(async () => ({ imageWidth: { max: 4000 }, imageHeight: { max: 3000 } })),
    takePhoto: vi.fn(async () => photo),
    ...parts,
  });

  it("asks for the camera's largest photo", async () => {
    const able = camera();
    expect(await takeStill(able)).toBe(photo);
    expect(able.takePhoto).toHaveBeenCalledWith({ imageWidth: 4000, imageHeight: 3000 });
  });

  it("limits very large sensors and keeps their shape", async () => {
    const huge = camera({
      getPhotoCapabilities: async () => ({ imageWidth: { max: 16384 }, imageHeight: { max: 12288 } }),
    });
    await takeStill(huge);
    expect(huge.takePhoto).toHaveBeenCalledWith({ imageWidth: 4096, imageHeight: 3072 });
  });

  it("still takes a photo when the sizes are unknown", async () => {
    const unknown = camera({ getPhotoCapabilities: vi.fn().mockRejectedValue(failure("UnknownError")) });
    expect(await takeStill(unknown)).toBe(photo);
    expect(unknown.takePhoto).toHaveBeenCalledWith();
  });

  it("gives up on a camera that fails, never answers or returns nothing", async () => {
    const failing = camera({ takePhoto: vi.fn().mockRejectedValue(failure("UnknownError")) });
    const silent = camera({ takePhoto: () => new Promise<Blob>(() => {}) });
    const empty = camera({ takePhoto: async () => new Blob([]) });
    expect(await takeStill(failing)).toBeNull();
    expect(await takeStill(silent, 10)).toBeNull();
    expect(await takeStill(empty)).toBeNull();
  });
});

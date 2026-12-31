import { fitWithin } from "./image";

/**
 * Largest first. Browsers pick the closest mode the camera has, so the first one means
 * "the most you can do". Some phones fail to start at that size, hence the second.
 * Used for both width and height, because Chrome crops an upright picture to a lower height.
 */
const STREAM_EDGES = [4096, 1920];
/** Long edge asked of a still. Sensors go far beyond it, at a cost in time and memory. */
const MAX_STILL_EDGE = 4096;
/** Some phones never answer takePhoto(). A normal one takes one to two seconds. */
const STILL_TIMEOUT_MS = 4000;

/** Errors that a smaller picture may avoid. A refused permission is not one of them. */
const SIZE_ERRORS = ["NotReadableError", "AbortError", "OverconstrainedError"];

type GetUserMedia = (constraints: MediaStreamConstraints) => Promise<MediaStream>;

/** Opens the rear camera at the highest resolution it will start with. */
export async function openSharpestStream(getUserMedia: GetUserMedia): Promise<MediaStream> {
  let failure: unknown;
  for (const edge of STREAM_EDGES) {
    try {
      return await getUserMedia({
        audio: false,
        // "ideal" still opens a laptop webcam when there is no rear camera.
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: edge },
          height: { ideal: edge },
        },
      });
    } catch (reason) {
      failure = reason;
      if (!(reason instanceof Error) || !SIZE_ERRORS.includes(reason.name)) break;
    }
  }
  throw failure;
}

/** Keeps the card in focus while the user moves. Does nothing on cameras without the setting. */
export async function focusContinuously(track: MediaStreamTrack): Promise<void> {
  // focusMode is missing from TypeScript's DOM types.
  const { focusMode } = (track.getCapabilities?.() ?? {}) as { focusMode?: string[] };
  if (!focusMode?.includes("continuous")) return;
  const constraint = { focusMode: "continuous" } as MediaTrackConstraintSet;
  await track.applyConstraints({ advanced: [constraint] }).catch(() => {});
}

interface PhotoSize {
  max?: number;
}

/** The part of the browser's ImageCapture used here; Safari and Firefox do not have it. */
export interface StillCamera {
  getPhotoCapabilities(): Promise<{ imageWidth?: PhotoSize; imageHeight?: PhotoSize }>;
  takePhoto(settings?: { imageWidth: number; imageHeight: number }): Promise<Blob>;
}

/**
 * Takes a real photo, which is focused and far sharper than a video frame.
 * Returns null if the camera refuses or does not answer; the caller then uses a video frame.
 */
export async function takeStill(
  camera: StillCamera,
  timeout = STILL_TIMEOUT_MS,
): Promise<Blob | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeout);
  });
  try {
    const still = await Promise.race([takeLargest(camera), tooLate]);
    return still?.size ? still : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function takeLargest(camera: StillCamera): Promise<Blob> {
  const { imageWidth, imageHeight } = await camera.getPhotoCapabilities().catch(() => ({}) as never);
  if (!imageWidth?.max || !imageHeight?.max) return camera.takePhoto();
  const size = fitWithin({ width: imageWidth.max, height: imageHeight.max }, MAX_STILL_EDGE);
  return camera.takePhoto({ imageWidth: size.width, imageHeight: size.height });
}

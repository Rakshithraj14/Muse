import { useEffect, useRef, useState } from "react";
import { cameraErrorMessage } from "../core/camera-error";
import { focusContinuously, openSharpestStream, takeStill, type StillCamera } from "../core/camera";
import { adaptiveCropRatio, centredCardRect, DEFAULT_CROP_SCALE } from "../core/crop";
import type { Size } from "../core/image";
import { isFullContact, type QrContact } from "../core/qr-contact";
import { MAX_PHOTO_EDGE, photoFromFile, photoFromVideo, type Photo } from "../photo";
import { readQr } from "../qr";
import { CropFrame } from "./CropFrame";
import { Icon } from "./Icon";
import { PhotoPicker } from "./PhotoPicker";

interface CameraCaptureProps {
  /** Called with a photo taken here or opened from a file. */
  onPhoto: (photo: Photo) => void;
  /** Called with a QR code seen by the camera. */
  onQr: (code: QrContact) => void;
  onCancel: () => void;
}

const QR_PAUSE_MS = 250;
/** Offline, the QR reader may not be downloaded yet; photos still work without it. */
const MAX_QR_FAILURES = 3;

export function CameraCapture({ onPhoto, onQr, onCancel }: CameraCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [attempt, setAttempt] = useState(0);
  // Replaced once the video reports its real size, and again when the phone is turned.
  const [frame, setFrame] = useState<Size>({ width: 4, height: 3 });
  const [ready, setReady] = useState(false);
  const [capturing, setCapturing] = useState(false);
  /** A code that may only be the company's website, so using it is up to the user. */
  const [code, setCode] = useState<QrContact | null>(null);
  const [error, setError] = useState("");
  const [pickerError, setPickerError] = useState("");

  useEffect(() => {
    let stream: MediaStream | undefined;
    let closed = false;

    function fail(errorName: string) {
      if (closed) return;
      setReady(false);
      setError(cameraErrorMessage(errorName));
    }

    openRearCamera().then(
      (opened) => {
        // The user may leave while the permission prompt is still open.
        if (closed) return stopStream(opened);
        stream = opened;
        // Fires when the camera is unplugged or its permission is withdrawn.
        opened.getVideoTracks()[0]?.addEventListener("ended", () => fail("AbortError"));
        if (videoRef.current) videoRef.current.srcObject = opened;
        for (const track of opened.getVideoTracks()) void focusContinuously(track);
      },
      (reason: unknown) => fail(reason instanceof Error ? reason.name : ""),
    );

    return () => {
      closed = true;
      if (stream) stopStream(stream);
    };
  }, [attempt]);

  useEffect(() => {
    if (!ready || capturing) return;
    let stopped = false;
    let timer = 0;
    let failures = 0;

    async function look() {
      try {
        const found = videoRef.current && (await readQr(videoRef.current));
        if (stopped) return;
        if (found && isFullContact(found)) return onQr(found);
        if (found) setCode(found);
      } catch (reason) {
        failures++;
        console.warn("Looking for a QR code failed.", reason);
      }
      if (!stopped && failures < MAX_QR_FAILURES) timer = window.setTimeout(look, QR_PAUSE_MS);
    }

    void look();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
    // onQr only starts the next step, so a new function does not restart the search.
  }, [ready, capturing]);

  async function capture() {
    const video = videoRef.current;
    if (!video || capturing) return;
    setCapturing(true);
    try {
      const photo = await takePhoto(video);
      // Skip the photo if the user has left the camera meanwhile.
      if (videoRef.current) onPhoto(photo);
    } catch (reason) {
      console.error("Taking the photo failed.", reason);
      if (videoRef.current) {
        setError("The photo could not be taken. Try again, or choose a photo instead.");
      }
    } finally {
      setCapturing(false);
    }
  }

  function updateFrame() {
    const { videoWidth = 0, videoHeight = 0 } = videoRef.current ?? {};
    if (videoWidth && videoHeight) setFrame({ width: videoWidth, height: videoHeight });
  }

  function retry() {
    setError("");
    setPickerError("");
    setReady(false);
    setCode(null);
    setAttempt((count) => count + 1);
  }

  if (error) {
    return (
      <div className="fade space-y-5">
        <h1>Camera unavailable</h1>
        <div role="alert" className="panel flex items-start gap-3.5 border-danger/30 bg-danger/5">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-danger/12 text-danger">
            <Icon name="alertCircle" className="size-5" />
          </span>
          <div className="space-y-1">
            <p className="font-bold text-text">Could not open camera</p>
            <p className="text-[0.9375rem] leading-relaxed">{error}</p>
          </div>
        </div>
        {pickerError && (
          <p role="alert" className="flex items-center gap-1.5 text-sm text-danger">
            <Icon name="alertCircle" className="size-4 shrink-0" />
            {pickerError}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <button type="button" className="btn btn-primary flex-1" onClick={retry}>
            Try again
          </button>
          <PhotoPicker label="Choose photo" onPick={onPhoto} onError={setPickerError} />
        </div>
        <button type="button" className="btn btn-quiet w-full" onClick={onCancel}>
          Back to Scan
        </button>
      </div>
    );
  }

  return (
    <div className="fade space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1>Take a photo</h1>
          <p role="status" className="mt-1 text-[0.9375rem]">
            {capturing
              ? "Hold steady."
              : ready
                ? "Fill the frame with the card or badge. QR codes are read by themselves."
                : "Starting camera. Allow access if your browser asks."}
          </p>
        </div>
      </div>
      <CropFrame image={frame} rect={centredCardRect(frame, DEFAULT_CROP_SCALE, adaptiveCropRatio(frame))}>
        <video
          ref={videoRef}
          aria-label="Camera view"
          autoPlay
          muted
          playsInline
          onLoadedMetadata={updateFrame}
          onResize={updateFrame}
          onPlaying={() => setReady(true)}
        />
        {!ready && (
          <div
            aria-hidden="true"
            className="pointer-events-none flex flex-col items-center justify-center gap-2.5 bg-[#0b0d08] text-sm text-[#c9cec1]"
          >
            <Icon name="camera" className="size-7 animate-pulse text-lime-frame" />
            <span>Connecting camera</span>
          </div>
        )}
      </CropFrame>
      {code && (
        <div
          role="status"
          className="fade flex items-center gap-3 rounded-[22px] border border-hairline bg-panel py-2.5 pr-2.5 pl-4"
        >
          <Icon name="qrCode" className="size-5 text-accent-text" strokeWidth={2} />
          <p className="min-w-0 flex-1">
            <span className="block text-[0.75rem] font-semibold text-muted">QR code</span>
            <span className="block truncate text-[0.875rem] font-bold text-text">{previewOf(code)}</span>
          </p>
          <button type="button" className="btn min-h-11 px-4 text-sm" onClick={() => onQr(code)}>
            Use code
          </button>
        </div>
      )}
      <div className="flex gap-3">
        <button
          type="button"
          className="btn btn-primary flex-1"
          disabled={!ready || capturing}
          onClick={capture}
        >
          <Icon name="aperture" />
          {capturing ? "Capturing..." : "Capture"}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function previewOf({ fields, notes }: QrContact): string {
  return fields.name || fields.phone || fields.email || fields.website || notes;
}

async function openRearCamera(): Promise<MediaStream> {
  // Browsers hide mediaDevices on plain HTTP, for example a phone testing over the LAN.
  if (!window.isSecureContext) throw new DOMException("", "InsecureContextError");
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("", "NotSupportedError");
  return openSharpestStream((constraints) => navigator.mediaDevices.getUserMedia(constraints));
}

/** A real photo opened like a chosen file where the browser can take one, else a video frame. */
async function takePhoto(video: HTMLVideoElement): Promise<Photo> {
  const track = (video.srcObject as MediaStream | null)?.getVideoTracks()[0];
  const { ImageCapture } = window as { ImageCapture?: new (track: MediaStreamTrack) => StillCamera };
  if (track?.readyState === "live" && ImageCapture) {
    const still = await takeStill(new ImageCapture(track));
    const photo = still && (await photoFromFile(still).catch(() => null));
    // Some cameras return a still smaller than their own video.
    const videoEdge = Math.min(MAX_PHOTO_EDGE, Math.max(video.videoWidth, video.videoHeight));
    if (photo && Math.max(photo.canvas.width, photo.canvas.height) >= videoEdge) return photo;
  }
  return photoFromVideo(video);
}

function stopStream(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

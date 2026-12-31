import { useEffect, useRef, useState } from "react";
import { cameraErrorMessage } from "../core/camera-error";
import {
  centredCardRect,
  DEFAULT_CROP_SCALE,
  detectOrientation,
  flipOrientation,
  ratioForOrientation,
  type Orientation,
} from "../core/crop";
import type { Size } from "../core/image";
import { photoFromVideo, type Photo } from "../photo";
import { CropFrame } from "./CropFrame";
import { Icon } from "./Icon";
import { PhotoPicker } from "./PhotoPicker";

interface CameraCaptureProps {
  onCapture: (photo: Photo) => void;
  /** A photo opened from a file, which has not been cropped yet. */
  onPick: (photo: Photo) => void;
  onCancel: () => void;
}

export function CameraCapture({ onCapture, onPick, onCancel }: CameraCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [attempt, setAttempt] = useState(0);
  // Replaced once the video reports its real size, and again when the phone is turned.
  const [frame, setFrame] = useState<Size>({ width: 4, height: 3 });
  const [manualOrientation, setManualOrientation] = useState<Orientation | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [pickerError, setPickerError] = useState("");

  const orientation = manualOrientation ?? detectOrientation(frame);
  const ratio = ratioForOrientation(orientation);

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
      },
      (reason: unknown) => fail(reason instanceof Error ? reason.name : ""),
    );

    return () => {
      closed = true;
      if (stream) stopStream(stream);
    };
  }, [attempt]);

  function capture() {
    if (!videoRef.current) return;
    try {
      onCapture(photoFromVideo(videoRef.current, ratio));
    } catch {
      setError("The photo could not be taken. Try again, or choose a photo instead.");
    }
  }

  function updateFrame() {
    const { videoWidth = 0, videoHeight = 0 } = videoRef.current ?? {};
    if (videoWidth && videoHeight) setFrame({ width: videoWidth, height: videoHeight });
  }

  function rotateGuide() {
    setManualOrientation(flipOrientation(orientation));
  }

  function retry() {
    setError("");
    setPickerError("");
    setReady(false);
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
          <PhotoPicker label="Choose photo" onPick={onPick} onError={setPickerError} />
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
            {ready
              ? "Fit the card or badge inside the frame and hold steady."
              : "Starting camera. Allow access if your browser asks."}
          </p>
        </div>
      </div>
      <CropFrame image={frame} rect={centredCardRect(frame, DEFAULT_CROP_SCALE, ratio)}>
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
      <div className="flex items-center justify-between gap-2 text-sm text-muted">
        <span className="inline-flex items-center gap-2 rounded-full border border-hairline bg-panel px-3 py-1 font-semibold">
          <span className="size-2 rounded-full bg-lime-frame" />
          {orientation === "portrait" ? "Portrait frame" : "Landscape frame"}
          {!manualOrientation && " (auto)"}
        </span>
        <button
          type="button"
          className="btn btn-quiet min-h-9 gap-1.5 px-2.5 text-sm"
          onClick={rotateGuide}
        >
          <Icon name="rotateCw" className="size-4" />
          Rotate guide
        </button>
      </div>
      <div className="flex gap-3">
        <button
          type="button"
          className="btn btn-primary flex-1"
          disabled={!ready}
          onClick={capture}
        >
          <Icon name="aperture" />
          Capture
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

async function openRearCamera(): Promise<MediaStream> {
  // Browsers hide mediaDevices on plain HTTP, for example a phone testing over the LAN.
  if (!window.isSecureContext) throw new DOMException("", "InsecureContextError");
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException("", "NotSupportedError");
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    // "ideal" still opens a laptop webcam when there is no rear camera.
    video: {
      facingMode: { ideal: "environment" },
      width: { ideal: 1920 },
      height: { ideal: 1080 },
    },
  });
}

function stopStream(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

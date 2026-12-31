import { useEffect, useRef, useState } from "react";
import { cameraErrorMessage } from "../core/camera-error";
import { centredCardRect, DEFAULT_CROP_SCALE } from "../core/crop";
import type { Size } from "../core/image";
import { photoFromVideo, type Photo } from "../photo";
import { CropFrame } from "./CropFrame";
import { Icon } from "./Icon";
import { PhotoPicker } from "./PhotoPicker";

interface CameraCaptureProps {
  subject: "card" | "badge";
  /** Width over height of the guide. */
  ratio: number;
  onCapture: (photo: Photo) => void;
  /** A photo opened from a file, which has not been cropped yet. */
  onPick: (photo: Photo) => void;
  onCancel: () => void;
}

export function CameraCapture(props: CameraCaptureProps) {
  const { subject, ratio, onCapture, onPick, onCancel } = props;
  const videoRef = useRef<HTMLVideoElement>(null);
  const [attempt, setAttempt] = useState(0);
  // Replaced once the video reports its real size, and again when the phone is turned.
  const [frame, setFrame] = useState<Size>({ width: 4, height: 3 });
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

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

  function retry() {
    setError("");
    setReady(false);
    setAttempt((count) => count + 1);
  }

  if (error) {
    return (
      <div className="fade space-y-5">
        <h1>Camera unavailable</h1>
        <p role="alert">{error}</p>
        <div className="flex flex-wrap gap-3">
          <button type="button" className="btn btn-primary flex-1" onClick={retry}>
            Try again
          </button>
          <PhotoPicker label="Choose a photo" onPick={onPick} />
          <button type="button" className="btn" onClick={onCancel}>
            Back
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="fade space-y-5">
      <h1>Take a photo</h1>
      <p role="status">
        {ready
          ? `Fit the ${subject} inside the frame and hold steady.`
          : "Starting the camera. Allow access if your browser asks."}
      </p>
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
      </CropFrame>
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

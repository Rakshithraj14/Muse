import { useEffect, useRef, useState } from "react";
import { cameraErrorMessage } from "../core/camera-error";
import { photoFromVideo, type Photo } from "../photo";
import { PhotoPicker } from "./PhotoPicker";

interface CameraCaptureProps {
  onCapture: (photo: Photo) => void;
  onCancel: () => void;
}

export function CameraCapture({ onCapture, onCancel }: CameraCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [attempt, setAttempt] = useState(0);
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
      onCapture(photoFromVideo(videoRef.current));
    } catch {
      setError("The photo could not be taken. Try again, or choose a photo instead.");
    }
  }

  function retry() {
    setError("");
    setReady(false);
    setAttempt((count) => count + 1);
  }

  if (error) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-semibold">Camera unavailable</h1>
        <p role="alert">{error}</p>
        <div className="flex flex-wrap gap-3">
          <button type="button" className="btn btn-primary flex-1" onClick={retry}>
            Try again
          </button>
          <PhotoPicker label="Choose a photo" onPick={onCapture} />
          <button type="button" className="btn" onClick={onCancel}>
            Back
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Take a photo</h1>
      <p role="status" className="text-muted">
        {ready
          ? "Fill the frame with the card and hold steady."
          : "Starting the camera. Allow access if your browser asks."}
      </p>
      <video
        ref={videoRef}
        className="max-h-[60dvh] min-h-48 w-full rounded-lg bg-black object-contain"
        aria-label="Camera view"
        autoPlay
        muted
        playsInline
        onPlaying={() => setReady(true)}
      />
      <div className="flex gap-3">
        <button
          type="button"
          className="btn btn-primary flex-1"
          disabled={!ready}
          onClick={capture}
        >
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

import type { ContactFields } from "@leadlens/shared";
import { useEffect, useRef, useState } from "react";
import { parseCardText } from "../core/ocr-parse";
import type { OcrProgress } from "../core/ocr-progress";
import { readText } from "../ocr";
import type { Photo } from "../photo";
import { PhotoPicker } from "./PhotoPicker";

interface PhotoReviewProps {
  photo: Photo;
  onRead: (fields: ContactFields) => void;
  onEnterByHand: () => void;
  onRetake: () => void;
  onPick: (photo: Photo) => void;
  onCancel: () => void;
}

/** Shows the photo before it is read, then the reading progress. */
export function PhotoReview(props: PhotoReviewProps) {
  const { photo, onRead, onEnterByHand, onRetake, onPick, onCancel } = props;
  const [progress, setProgress] = useState<OcrProgress | null>(null);
  const [error, setError] = useState("");
  const reading = useRef<AbortController>(undefined);

  useEffect(() => () => reading.current?.abort(), []);

  async function read() {
    const controller = new AbortController();
    reading.current = controller;
    setError("");
    try {
      const text = await readText(photo.canvas, setProgress, controller.signal);
      if (!controller.signal.aborted) onRead(parseCardText(text));
    } catch (reason) {
      if (controller.signal.aborted) return;
      console.error("Reading the card failed.", reason);
      setProgress(null);
      setError(
        "The card could not be read. The first scan needs an internet connection to download the text reader. Try again, or enter the details by hand.",
      );
    }
  }

  function stopReading() {
    reading.current?.abort();
    setProgress(null);
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Check the photo</h1>
      <img
        src={photo.previewUrl}
        alt="The card to read"
        className="max-h-[60dvh] w-full rounded-lg border border-border object-contain"
      />
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {progress ? (
        <div className="space-y-3">
          <p role="status">{progress.label}</p>
          <progress
            className="h-2 w-full accent-accent"
            aria-label={progress.label}
            value={progress.value ?? undefined}
          />
          <button type="button" className="btn w-full" onClick={stopReading}>
            Stop
          </button>
        </div>
      ) : (
        <>
          <p className="text-muted">Make sure the text is sharp and upright.</p>
          <div className="flex gap-3">
            <button type="button" className="btn btn-primary flex-1" onClick={read}>
              Read card
            </button>
            <button type="button" className="btn" onClick={onEnterByHand}>
              Enter by hand
            </button>
          </div>
          <div className="flex flex-wrap gap-3">
            <button type="button" className="btn flex-1" onClick={onRetake}>
              Retake
            </button>
            <PhotoPicker label="Choose another" onPick={onPick} />
            <button type="button" className="btn" onClick={onCancel}>
              Cancel
            </button>
          </div>
        </>
      )}
    </div>
  );
}

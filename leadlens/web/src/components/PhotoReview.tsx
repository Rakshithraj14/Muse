import type { ContactFields } from "@leadlens/shared";
import { useEffect, useRef, useState } from "react";
import { parseCardText } from "../core/ocr-parse";
import type { OcrProgress } from "../core/ocr-progress";
import { readText } from "../ocr";
import type { Photo } from "../photo";
import { Icon } from "./Icon";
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
  const [pickerError, setPickerError] = useState("");
  const reading = useRef<AbortController>(undefined);

  useEffect(() => () => reading.current?.abort(), []);

  async function read() {
    const controller = new AbortController();
    reading.current = controller;
    setError("");
    setPickerError("");
    try {
      const text = await readText(photo.canvas, setProgress, controller.signal);
      if (!controller.signal.aborted) onRead(parseCardText(text));
    } catch (reason) {
      if (controller.signal.aborted) return;
      console.error("Reading the photo failed.", reason);
      setProgress(null);
      setError(
        "Could not read text from this photo. The first scan needs an internet connection to download the text reader. Try again, or enter the details by hand.",
      );
    }
  }

  function stopReading() {
    reading.current?.abort();
    setProgress(null);
  }

  const percent = progress?.value !== null && progress?.value !== undefined
    ? Math.round(progress.value * 100)
    : null;

  return (
    <div className="fade space-y-5">
      <div>
        <h1>Check the photo</h1>
        <p className="mt-1.5 text-[0.9375rem] text-muted">
          Make sure the text is sharp and upright.
        </p>
      </div>
      <img
        src={photo.previewUrl}
        alt="The photo to read"
        className="photo max-h-[52dvh]"
      />
      {(error || pickerError) && (
        <div role="alert" className="panel flex items-start gap-3 border-danger/35 bg-danger/8">
          <Icon name="alertCircle" className="mt-0.5 size-5 shrink-0 text-danger" />
          <p className="text-[0.9375rem] leading-relaxed text-text">{error || pickerError}</p>
        </div>
      )}
      {progress ? (
        <div className="stat-hero space-y-4">
          <div className="flex items-end justify-between gap-3">
            <p role="status" className="flex items-center gap-2.5 text-[0.9375rem] font-bold text-stat-hero-ink">
              <Icon name="aperture" className="size-5 animate-spin text-lime-frame" strokeWidth={2.2} />
              {progress.label}
            </p>
            {percent !== null && (
              <span className="numeral text-[2.5rem] text-lime-frame">
                {percent}%
              </span>
            )}
          </div>
          <progress
            className="reading"
            aria-label={progress.label}
            value={progress.value ?? undefined}
          />
          <button
            type="button"
            className="btn w-full border-white/15 bg-white/8 text-[#f5f7f0] hover:bg-white/16"
            onClick={stopReading}
          >
            Stop
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex gap-3">
            <button type="button" className="btn btn-primary min-h-14 flex-1" onClick={read}>
              <Icon name="aperture" className="size-5" strokeWidth={2.2} />
              Read photo
            </button>
            <button type="button" className="btn min-h-14" onClick={onEnterByHand}>
              Enter by hand
            </button>
          </div>
          <div className="flex flex-wrap gap-3">
            <button type="button" className="btn flex-1" onClick={onRetake}>
              <Icon name="camera" />
              Retake
            </button>
            <PhotoPicker label="Choose another" onPick={onPick} onError={setPickerError} />
          </div>
          <button type="button" className="btn btn-quiet w-full" onClick={onCancel}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

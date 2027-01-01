import { useEffect, useRef, useState } from "react";
import { hasContactField } from "../core/lead-fields";
import { PREPARING, type OcrProgress } from "../core/ocr-progress";
import { isFullContact, type QrContact } from "../core/qr-contact";
import type { CardReading } from "../core/read-card";
import { readPhoto } from "../ocr";
import type { Photo } from "../photo";
import { planStore } from "../plan";
import { readQr } from "../qr";
import { Icon } from "./Icon";
import { PhotoPicker } from "./PhotoPicker";
import { NoScansNotice } from "./ScansLeft";

interface PhotoReadingProps {
  photo: Photo;
  /** Stays the same while one photo is read again, such as after cropping it, so that it counts once. */
  scanId: string;
  /**
   * Called with what was printed, what a QR code held, or both. The print is null when the
   * code was enough, or when only the code could be read. `isOverLimit` says that the print was
   * left out because no scans are left.
   */
  onRead: (reading: CardReading | null, code: QrContact | null, isOverLimit?: boolean) => void;
  /** Given only when the card was not found, so cropping by hand may help. */
  onAdjust?: () => void;
  onRetake: () => void;
  onPick: (photo: Photo) => void;
  /** Keeps the photo and leaves the fields to the user. Offered when no scans are left. */
  onByHand: () => void;
  onCancel: () => void;
}

/** Reads the photo as soon as it is shown. The other buttons appear if that stops or fails. */
export function PhotoReading(props: PhotoReadingProps) {
  const { photo, scanId, onRead, onAdjust, onRetake, onPick, onByHand, onCancel } = props;
  const [progress, setProgress] = useState<OcrProgress | null>(PREPARING);
  const [error, setError] = useState("");
  const [pickerError, setPickerError] = useState("");
  const [isOverLimit, setIsOverLimit] = useState(false);
  const reading = useRef<AbortController>(undefined);

  useEffect(() => {
    void read();
    return () => reading.current?.abort();
    // Only a new photo starts a new reading, not a new onRead function.
  }, [photo]);

  async function read() {
    const controller = new AbortController();
    reading.current = controller;
    setError("");
    setPickerError("");
    setIsOverLimit(false);
    setProgress(PREPARING);
    const code = await readQr(photo.canvas).catch((reason: unknown) => {
      console.warn("Looking for a QR code failed.", reason);
      return null;
    });
    if (controller.signal.aborted) return;
    if (code && isFullContact(code)) return onRead(null, code);
    /** What the code holds is still shown, as codes are not counted. */
    const stopAtLimit = () => {
      if (code) return onRead(null, code, true);
      setProgress(null);
      setIsOverLimit(true);
    };
    const canScan = await planStore.canScan(scanId);
    if (controller.signal.aborted) return;
    if (!canScan) return stopAtLimit();
    try {
      const result = await readPhoto(photo, setProgress, controller.signal);
      if (controller.signal.aborted) return;
      // A photo without contact details is not counted.
      const isCounted = !hasContactField(result.fields) || (await planStore.claim(scanId));
      if (controller.signal.aborted) return;
      if (isCounted) onRead(result, code);
      else stopAtLimit();
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (code) return onRead(null, code);
      console.error("Reading the photo failed.", reason);
      setProgress(null);
      setError(
        "Could not read text from this photo. The first scan needs an internet connection to download the text reader. Try again, or take a clearer photo.",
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
        <h1>{progress ? "Reading the card" : isOverLimit ? "No scans left" : "Read this photo?"}</h1>
        <p className="mt-1.5 text-[0.9375rem] text-muted">
          {isOverLimit
            ? "This photo was not read."
            : photo.card
            ? "The card was found and cropped for you."
            : "No clear card edges, so everything here is read."}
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
      {isOverLimit && <NoScansNotice />}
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
            {isOverLimit ? (
              <button type="button" className="btn min-h-14 flex-1" onClick={onByHand}>
                <Icon name="pencil" className="size-5" strokeWidth={2} />
                Type it in myself
              </button>
            ) : (
              <button type="button" className="btn btn-primary min-h-14 flex-1" onClick={read}>
                <Icon name="aperture" className="size-5" strokeWidth={2.2} />
                Read photo
              </button>
            )}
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
      {onAdjust && !isOverLimit && (
        <button type="button" className="btn btn-quiet w-full" onClick={onAdjust}>
          Adjust crop
        </button>
      )}
    </div>
  );
}

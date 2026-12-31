import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { centredCardRect, DEFAULT_CROP_SCALE, moveRect, scaleRect } from "../core/crop";
import { cropPhoto, type Photo } from "../photo";
import { CropFrame } from "./CropFrame";

interface PhotoCropProps {
  photo: Photo;
  subject: "card" | "badge";
  /** Width over height of the frame. */
  ratio: number;
  onDone: (photo: Photo) => void;
  onCancel: () => void;
}

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Lets the user place a card- or badge-shaped frame over a chosen photo. */
export function PhotoCrop({ photo, subject, ratio, onDone, onCancel }: PhotoCropProps) {
  const image = photo.canvas;
  const [scale, setScale] = useState(DEFAULT_CROP_SCALE);
  const [rect, setRect] = useState(() => centredCardRect(image, DEFAULT_CROP_SCALE, ratio));
  const lastPoint = useRef<{ x: number; y: number } | null>(null);

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    lastPoint.current = { x: event.clientX, y: event.clientY };
  }

  function drag(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || !lastPoint.current) return;
    const pixelsPerPoint = image.width / event.currentTarget.clientWidth;
    const dx = (event.clientX - lastPoint.current.x) * pixelsPerPoint;
    const dy = (event.clientY - lastPoint.current.y) * pixelsPerPoint;
    lastPoint.current = { x: event.clientX, y: event.clientY };
    setRect((current) => moveRect(current, dx, dy, image));
  }

  function nudge(event: KeyboardEvent) {
    const arrow = ARROWS[event.key];
    if (!arrow) return;
    event.preventDefault();
    const step = image.width / 50;
    setRect((current) => moveRect(current, arrow[0] * step, arrow[1] * step, image));
  }

  function resize(next: number) {
    setScale(next);
    setRect((current) => scaleRect(current, next, image, ratio));
  }

  return (
    <div className="fade space-y-5">
      <h1>Crop to the {subject}</h1>
      <p id="crop-help">
        Drag the frame, or use the arrow keys, until the {subject} fits inside.
      </p>
      <CropFrame image={image} rect={rect}>
        <div
          role="group"
          tabIndex={0}
          aria-label="Crop position"
          aria-describedby="crop-help"
          className="cursor-move touch-none select-none"
          onPointerDown={startDrag}
          onPointerMove={drag}
          onPointerUp={() => (lastPoint.current = null)}
          onPointerCancel={() => (lastPoint.current = null)}
          onKeyDown={nudge}
        >
          <img src={photo.previewUrl} alt="The chosen photo" className="size-full" draggable={false} />
        </div>
      </CropFrame>
      <label className="label">
        Frame size
        <input
          type="range"
          className="mt-1 block min-h-11 w-full accent-accent"
          min={0.3}
          max={1}
          step={0.01}
          value={scale}
          aria-valuetext={`${Math.round(scale * 100)}%`}
          onChange={(event) => resize(event.target.valueAsNumber)}
        />
      </label>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className="btn btn-primary flex-1"
          onClick={() => onDone(cropPhoto(photo, rect))}
        >
          Crop
        </button>
        <button type="button" className="btn" onClick={() => onDone(photo)}>
          Use whole photo
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

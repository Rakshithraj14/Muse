import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import {
  centredCardRect,
  flipOrientation,
  MIN_CROP_SCALE,
  moveRect,
  ratioForOrientation,
  scaleRect,
  startingFrame,
  type Orientation,
} from "../core/crop";
import { locateCard } from "../core/card-locate";
import { cropPhoto, grayFromCanvas, type Photo } from "../photo";
import { CropFrame } from "./CropFrame";
import { Icon } from "./Icon";

interface PhotoCropProps {
  photo: Photo;
  onDone: (photo: Photo) => void;
  onCancel: () => void;
}

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Lets the user place an orientation-aware card or badge frame over a chosen photo. */
export function PhotoCrop({ photo, onDone, onCancel }: PhotoCropProps) {
  const image = photo.canvas;
  const [start] = useState(() => startingFrame(image, locateCard(grayFromCanvas(image))));
  const [orientation, setOrientation] = useState<Orientation>(start.orientation);
  const [scale, setScale] = useState(start.scale);
  const ratio = ratioForOrientation(orientation);
  const [rect, setRect] = useState(start.rect);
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

  function rotateFrame() {
    const next = flipOrientation(orientation);
    setOrientation(next);
    setRect(centredCardRect(image, scale, ratioForOrientation(next)));
  }

  return (
    <div className="fade space-y-5">
      <div>
        <h1>Frame your scan</h1>
        <p id="crop-help" className="mt-1 text-[0.9375rem]">
          Drag the frame, or use arrow keys, until the card or badge fits inside.
        </p>
      </div>
      <CropFrame image={image} rect={rect}>
        <div
          role="group"
          tabIndex={0}
          aria-label="Crop position"
          aria-describedby="crop-help"
          className="cursor-move touch-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lime-frame"
          onPointerDown={startDrag}
          onPointerMove={drag}
          onPointerUp={() => (lastPoint.current = null)}
          onPointerCancel={() => (lastPoint.current = null)}
          onKeyDown={nudge}
        >
          <img
            src={photo.previewUrl}
            alt="The chosen photo"
            className="size-full"
            draggable={false}
          />
        </div>
      </CropFrame>
      <div className="flex items-center justify-between gap-2 text-sm text-muted">
        <span className="inline-flex items-center gap-2 rounded-full border border-hairline bg-panel px-3 py-1 font-semibold">
          <span className="size-2 rounded-full bg-lime-frame" />
          {orientation === "portrait" ? "Portrait frame" : "Landscape frame"}
          {orientation === start.orientation && " (auto)"}
        </span>
        <button
          type="button"
          className="btn btn-quiet min-h-9 gap-1.5 px-2.5 text-sm"
          onClick={rotateFrame}
        >
          <Icon name="rotateCw" className="size-4" />
          Rotate frame
        </button>
      </div>
      <div className="panel py-3.5">
        <div className="flex items-center justify-between text-sm">
          <label htmlFor="crop-size-slider" className="font-bold text-text">
            Frame size
          </label>
          <span className="text-muted tabular-nums">{Math.round(scale * 100)}%</span>
        </div>
        <input
          id="crop-size-slider"
          type="range"
          className="range-input"
          min={MIN_CROP_SCALE}
          max={1}
          step={0.01}
          value={scale}
          aria-valuetext={`${Math.round(scale * 100)}%`}
          onChange={(event) => resize(event.target.valueAsNumber)}
        />
      </div>
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          className="btn btn-primary flex-1"
          onClick={() => onDone(cropPhoto(photo, rect))}
        >
          Use crop
        </button>
        <button type="button" className="btn" onClick={() => onDone(photo)}>
          Use whole photo
        </button>
      </div>
      <button type="button" className="btn btn-quiet w-full" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

import type { ReactNode } from "react";
import type { Rect } from "../core/crop";
import type { Size } from "../core/image";
import { Brackets } from "./Brackets";

interface CropFrameProps {
  image: Size;
  /** The part that stays bright, in image pixels. */
  rect: Rect;
  /** The photo or video; it is stretched to fill the frame, which has the same shape. */
  children: ReactNode;
}

/** Shows an image at its own shape and dims everything outside the guide. */
export function CropFrame({ image, rect, children }: CropFrameProps) {
  const ratio = image.width / image.height;
  return (
    <div
      className="relative mx-auto overflow-hidden rounded-2xl border border-[#243552] bg-[#0a1220] shadow-(--viewfinder-shadow) *:absolute *:inset-0 *:size-full"
      style={{ aspectRatio: ratio, width: `min(100%, ${58 * ratio}dvh)` }}
    >
      {children}
      <div
        className="pointer-events-none rounded-xl border border-dashed border-cyan/75 shadow-[0_0_0_9999px_rgb(5_9_16/0.6)] transition-[left,top,width,height] duration-150 ease-out"
        style={{
          left: `${(rect.x / image.width) * 100}%`,
          top: `${(rect.y / image.height) * 100}%`,
          width: `${(rect.width / image.width) * 100}%`,
          height: `${(rect.height / image.height) * 100}%`,
        }}
      >
        <Brackets className="-inset-px" />
      </div>
    </div>
  );
}

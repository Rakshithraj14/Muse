import type { PublicCard } from "@leadlens/shared";
import { useMemo, useRef, useState } from "react";
import { qrShape } from "../core/qr-shape";
import { saveQrImage } from "../qr-image";
import { Icon } from "./Icon";

/** Long names get smaller type instead of a cut-off end. */
function nameSize(name: string): string {
  if (name.length > 40) return "text-[1.375rem] sm:text-[1.625rem]";
  return name.length > 18 ? "text-[1.875rem] sm:text-[2.25rem]" : "text-[2.375rem] sm:text-[3rem]";
}

/** The card as an object: details in front, its QR code on the back for others to scan. */
export function VisitingCard({ card, url }: { card: PublicCard; url: string }) {
  const [isTurned, setIsTurned] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const showButton = useRef<HTMLButtonElement>(null);
  const hideButton = useRef<HTMLButtonElement>(null);
  const qr = useMemo(() => qrShape(url), [url]);

  function turn(next: boolean) {
    setIsTurned(next);
    // The side that turns away cannot keep the focus. Wait until the other one can take it.
    requestAnimationFrame(() => (next ? hideButton : showButton).current?.focus({ preventScroll: true }));
  }

  return (
    <div className="[perspective:1400px]" onKeyDown={(event) => event.key === "Escape" && isTurned && turn(false)}>
      <div className="visiting-card" data-turned={isTurned}>
        <div className="visiting-card-face flex flex-col justify-between gap-8 p-5 sm:p-7" inert={isTurned}>
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            // Sits above a name of one line. Longer ones reach it, so it steps back.
            className={`aperture-open pointer-events-none absolute -top-14 -right-10 size-46 sm:-top-16 sm:-right-12 sm:size-60 ${
              card.name.length > 18 ? "text-[#c8f135]/15" : "text-[#c8f135]"
            }`}
            fill="none"
            stroke="currentColor"
            strokeWidth="0.7"
            strokeLinecap="round"
          >
            <path d="M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M14.31 8l5.74 9.94M9.69 8h11.48M7.38 12l5.74-9.94M9.69 16 3.95 6.06M14.31 16H2.83M16.62 12l-5.74 9.94" />
          </svg>
          <button ref={showButton} type="button" className="card-button relative self-start" onClick={() => turn(true)}>
            <Icon name="qrCode" className="size-4.5 text-[#c8f135]" strokeWidth={2} />
            Show QR code
          </button>
          <div className="relative wrap-anywhere">
            <h1 className={`${nameSize(card.name)} leading-[1.02] text-[#f5f7f0] sm:leading-[1]`}>{card.name}</h1>
            {(card.title || card.company) && (
              <p className="mt-2.5 text-[1rem] leading-snug font-medium text-[#c9cec1]">
                {card.title}
                {card.title && card.company && <span className="text-[#a1a896]"> at </span>}
                {card.company && <span className="font-bold text-[#f5f7f0]">{card.company}</span>}
              </p>
            )}
          </div>
        </div>

        <div
          className="visiting-card-face visiting-card-back flex items-center gap-3 p-4 sm:gap-6 sm:p-6"
          inert={!isTurned}
        >
          <svg
            role="img"
            aria-label={`QR code of ${url}`}
            viewBox={`0 0 ${qr.size} ${qr.size}`}
            className="w-[46%] max-w-56 shrink-0 rounded-[18px] bg-[#fbfcf8]"
            shapeRendering="crispEdges"
          >
            <path d={qr.path} fill="#0b0d06" />
          </svg>
          <div className="flex min-w-0 flex-1 flex-col items-start gap-3">
            <p className="text-[0.9375rem] leading-snug font-bold wrap-anywhere">Scan to open this card</p>
            <button
              type="button"
              className="card-button px-3"
              onClick={() => saveQrImage(qr, card.slug).catch(() => setSaveFailed(true))}
            >
              <Icon name="download" className="size-4.5" strokeWidth={2} />
              Save image
            </button>
            <button ref={hideButton} type="button" className="card-button px-3" onClick={() => turn(false)}>
              <Icon name="rotateCw" className="size-4.5" strokeWidth={2} />
              Turn back
            </button>
            {saveFailed && (
              <p role="alert" className="text-[0.8125rem] font-semibold text-[#f5b841]">
                Not saved. Take a screenshot instead.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

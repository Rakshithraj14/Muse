import type { PublicCard } from "@leadlens/shared";
import { useMemo, useRef, useState } from "react";
import { personInitials } from "../core/lead-actions";
import { qrShape } from "../core/qr-shape";
import { saveQrImage } from "../qr-image";
import { Icon, type IconName } from "./Icon";

/** Sized by the card's own width, and smaller for long names instead of a cut-off end. */
function nameSize(name: string): string {
  if (name.length > 40) return "text-[clamp(1.125rem,4.6cqi,1.5rem)]";
  return name.length > 18 ? "text-[clamp(1.3125rem,5.8cqi,1.875rem)]" : "text-[clamp(1.5rem,7.2cqi,2.375rem)]";
}

interface VisitingCardProps {
  card: PublicCard;
  /** Where the QR code leads, or null while there is nothing to open yet. */
  url: string | null;
  nameAs?: "h1" | "p";
}

/** The card as an object: details in front, its QR code on the back for others to scan. */
export function VisitingCard({ card, url, nameAs: Name = "h1" }: VisitingCardProps) {
  const [wantsBack, setWantsBack] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const showButton = useRef<HTMLButtonElement>(null);
  const hideButton = useRef<HTMLButtonElement>(null);
  const qr = useMemo(() => url && qrShape(url), [url]);
  const isTurned = wantsBack && qr !== null;

  function turn(next: boolean) {
    setWantsBack(next);
    // The side that turns away cannot keep the focus. Wait until the other one can take it.
    requestAnimationFrame(() => (next ? hideButton : showButton).current?.focus({ preventScroll: true }));
  }

  const rows: Array<{ icon: IconName; label: string; text: string }> = [
    { icon: "mail", label: "Email", text: card.email },
    { icon: "phone", label: "Phone", text: card.phone },
    { icon: "globe", label: "Website", text: card.website.replace(/^(?:https?:\/\/)?(?:www\.)?|\/$/gi, "") },
    { icon: "mapPin", label: "Location", text: card.location },
  ];
  const shown = rows.filter(({ text }) => text.trim());

  return (
    <div
      className="@container [perspective:1400px]"
      onKeyDown={(event) => event.key === "Escape" && isTurned && turn(false)}
    >
      <div className="visiting-card" data-turned={isTurned}>
        <div className="visiting-card-face flex flex-col" inert={isTurned}>
          <div className="flex flex-1 flex-col justify-between gap-6 p-5 @md:p-7">
            <div className="flex items-center gap-3.5 @md:gap-5">
              <span
                aria-hidden="true"
                className="flex size-14 shrink-0 items-center justify-center rounded-[18px] bg-[#c8f135] font-heading text-[1.25rem] font-extrabold tracking-[-0.02em] text-[#0b0d06] @md:size-18 @md:rounded-[22px] @md:text-[1.625rem]"
              >
                {personInitials(card.name)}
              </span>
              <div className="min-w-0 wrap-anywhere">
                <Name
                  className={`font-heading leading-[1.04] font-extrabold tracking-[-0.03em] text-balance text-[#f5f7f0] ${nameSize(card.name)}`}
                >
                  {card.name}
                </Name>
                {(card.title || card.company) && (
                  <p className="mt-1.5 text-[0.9375rem] leading-snug font-medium text-[#c9cec1] @md:text-[1.0625rem]">
                    {card.title}
                    {card.title && card.company && " at "}
                    {card.company && <span className="font-bold text-[#f5f7f0]">{card.company}</span>}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-end justify-between gap-4">
              <ul className="min-w-0 space-y-2.5 text-[0.875rem] leading-snug font-medium text-[#e4e8db] @md:text-[0.9375rem]">
                {shown.map(({ icon, label, text }) => (
                  <li key={label} className="flex gap-2.5 wrap-anywhere">
                    <Icon name={icon} className="mt-px size-4.5 shrink-0 text-[#c8f135]" strokeWidth={2} />
                    <span className="min-w-0">
                      <span className="sr-only">{label}: </span>
                      {icon === "mail" ? <EmailText email={text} /> : text}
                    </span>
                  </li>
                ))}
              </ul>
              <button
                ref={showButton}
                type="button"
                className="lens-button"
                disabled={!qr}
                aria-label={qr ? "Show QR code" : "QR code, ready once the card is saved"}
                onClick={() => turn(true)}
              >
                <LensRing />
                <Icon name="qrCode" className="size-6 @md:size-7" strokeWidth={2} />
                <span className="text-[0.75rem] font-bold">QR code</span>
              </button>
            </div>
          </div>

          <p className="flex items-center justify-between gap-4 border-t border-[#c8f135]/20 px-5 py-3 text-[0.8125rem] font-semibold text-[#a1a896] @md:px-7">
            <span className="truncate">/c/{card.slug}</span>
            <span className="shrink-0 font-heading font-extrabold tracking-[-0.02em] text-[#f5f7f0]">
              Lead<span className="text-[#c8f135]">Lens</span>
            </span>
          </p>
        </div>

        <div
          className="visiting-card-face visiting-card-back flex items-center gap-4 p-4 @md:gap-6 @md:p-6"
          inert={!isTurned}
        >
          {qr && (
            <svg
              role="img"
              aria-label={`QR code of ${url}`}
              viewBox={`0 0 ${qr.size} ${qr.size}`}
              className="w-[50%] max-w-60 shrink-0 rounded-[18px] bg-[#fbfcf8]"
              shapeRendering="crispEdges"
            >
              <path d={qr.path} fill="#0b0d06" />
            </svg>
          )}
          <div className="flex min-w-0 flex-1 flex-col items-start gap-3">
            <p className="text-[0.9375rem] leading-snug font-bold wrap-anywhere">Scan to open this card</p>
            <button
              type="button"
              className="card-button px-3"
              onClick={() => qr && saveQrImage(qr, card.slug).catch(() => setSaveFailed(true))}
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

/** A long address breaks before its "@" first. */
function EmailText({ email }: { email: string }) {
  const at = email.lastIndexOf("@");
  if (at < 1) return email;
  return (
    <>
      {email.slice(0, at)}
      <wbr />
      {email.slice(at)}
    </>
  );
}

/** The outer ring of the logo's aperture: six blades, each ending where the next one starts. */
function LensRing() {
  return (
    <svg aria-hidden="true" viewBox="0 0 100 100" className="aperture-open absolute inset-0 size-full" fill="none">
      <circle cx="50" cy="50" r="46" stroke="#c8f135" strokeOpacity="0.2" strokeWidth="5" />
      <circle
        cx="50"
        cy="50"
        r="46"
        pathLength="60"
        stroke="#c8f135"
        strokeWidth="5"
        strokeLinecap="round"
        strokeDasharray="7 3"
      />
    </svg>
  );
}

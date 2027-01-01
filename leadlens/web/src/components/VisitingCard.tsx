import type { PublicCard } from "@leadlens/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  calendlyLabel,
  deriveCardTheme,
  linkedinHandle,
  safeLogoSrc,
  safeProfilePhotoSrc,
  terminalLine,
} from "../core/card-theme";
import { personInitials } from "../core/lead-actions";
import { qrShape } from "../core/qr-shape";
import { saveQrImage } from "../qr-image";
import { Icon } from "./Icon";

/** Sized by the card's own width, and smaller for long names instead of a cut-off end. */
function nameSize(name: string): string {
  if (name.length > 36) return "text-[clamp(1.125rem,3.8cqi,1.5rem)]";
  if (name.length > 18) return "text-[clamp(1.3125rem,5cqi,1.875rem)]";
  return "text-[clamp(1.625rem,6.4cqi,2.375rem)]";
}

interface VisitingCardProps {
  card: PublicCard;
  /** Where the QR code leads, or null while there is nothing to open yet. */
  url: string | null;
  nameAs?: "h1" | "p";
}

/**
 * 3D flipping digital visiting card:
 * front face carries the adaptive brand colour, logo, identity, terminal command line,
 * TEL/MAIL/IN contact chips, and PCB circuit traces;
 * back face is matte black with a large, scannable brand-tinted QR square.
 */
export function VisitingCard({ card, url, nameAs: Name = "h1" }: VisitingCardProps) {
  const [wantsBack, setWantsBack] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [photoBroken, setPhotoBroken] = useState(false);
  const [logoBroken, setLogoBroken] = useState(false);
  const showButton = useRef<HTMLButtonElement>(null);
  const hideButton = useRef<HTMLButtonElement>(null);

  const theme = useMemo(() => deriveCardTheme(card.brandColor), [card.brandColor]);
  const qr = useMemo(() => (url ? qrShape(url) : null), [url]);
  const rawPhotoSrc = useMemo(() => safeProfilePhotoSrc(card.photoUrl), [card.photoUrl]);
  const rawLogoSrc = useMemo(() => safeLogoSrc(card.logoUrl), [card.logoUrl]);
  const photoSrc = photoBroken ? null : rawPhotoSrc;
  const logoSrc = logoBroken ? null : rawLogoSrc;
  const command = useMemo(() => terminalLine(card), [card.name, card.website, card.email, card.company]);
  const inHandle = linkedinHandle(card.linkedin);
  const calText = calendlyLabel(card.calendly);
  const isTurned = wantsBack && qr !== null;

  useEffect(() => {
    setPhotoBroken(false);
  }, [rawPhotoSrc]);

  useEffect(() => {
    setLogoBroken(false);
  }, [rawLogoSrc]);

  function turn(next: boolean) {
    setWantsBack(next);
    // The side that turns away cannot keep the focus. Wait until the other one can take it.
    requestAnimationFrame(() => (next ? hideButton : showButton).current?.focus({ preventScroll: true }));
  }

  const chips: Array<{ tag: string; label: string; value: string; isEmail?: boolean }> = [];
  if (card.phone.trim()) chips.push({ tag: "TEL", label: "Phone", value: card.phone.trim() });
  if (card.email.trim()) chips.push({ tag: "MAIL", label: "Email", value: card.email.trim(), isEmail: true });
  if (inHandle) chips.push({ tag: "IN", label: "LinkedIn", value: inHandle });
  if (calText) chips.push({ tag: "CAL", label: "Calendly", value: calText });

  const markText = (card.company.trim() || card.name.trim()).slice(0, 1).toUpperCase() || personInitials(card.name);
  const cardShadow = `0 22px 48px -24px rgb(0 0 0 / 0.8), 0 0 42px -16px ${theme.base}55`;

  return (
    <div
      className="@container [perspective:1400px]"
      onKeyDown={(event) => event.key === "Escape" && isTurned && turn(false)}
    >
      <div className="visiting-card" data-turned={isTurned}>
        {/* Front face: adaptive brand colour with logo, identity, terminal line, chips, and circuit traces */}
        <article
          aria-label={`Visiting card for ${card.name}`}
          className="visiting-card-face flex flex-col justify-between px-5 pt-5 pb-4 @[28rem]:px-7 @[28rem]:pt-6 @[28rem]:pb-5"
          style={{
            background: theme.panelGradient,
            borderColor: theme.panelBorder,
            color: theme.panelInk,
            boxShadow: cardShadow,
          }}
          inert={isTurned}
        >
          {/* Subtle top-left registration bracket */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-3 left-3 size-3.5 border-t border-l"
            style={{ borderColor: theme.cornerMarkInk }}
          />

          <div className="relative z-10 flex flex-1 flex-col justify-between gap-5 pb-14 @[28rem]:gap-6 @[28rem]:pb-16">
            {/* Top row: profile photo / logo badge + flip trigger */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                {photoSrc && (
                  <div
                    className="size-13 shrink-0 overflow-hidden rounded-full border-2 @[28rem]:size-14"
                    style={{
                      borderColor: theme.logoBorder,
                      backgroundColor: theme.logoBg,
                      boxShadow: "0 6px 16px -8px rgb(0 0 0 / 0.45)",
                    }}
                  >
                    <img
                      src={photoSrc}
                      alt={card.name}
                      className="size-full object-cover"
                      onError={() => setPhotoBroken(true)}
                    />
                  </div>
                )}
                {(!photoSrc || logoSrc) && (
                  <div
                    className={`flex shrink-0 items-center justify-center overflow-hidden border ${
                      photoSrc
                        ? "size-9 rounded-[10px] @[28rem]:size-10"
                        : "size-13 rounded-[14px] @[28rem]:size-14"
                    }`}
                    style={{
                      backgroundColor: logoSrc ? "#ffffff" : theme.logoBg,
                      borderColor: theme.logoBorder,
                      color: theme.logoInk,
                      boxShadow: "0 6px 16px -8px rgb(0 0 0 / 0.45)",
                    }}
                  >
                    {logoSrc ? (
                      <img
                        src={logoSrc}
                        alt={card.company ? `${card.company} logo` : `${card.name} logo`}
                        className="size-full object-contain p-1"
                        onError={() => setLogoBroken(true)}
                      />
                    ) : (
                      <span aria-hidden="true" className="font-heading text-[1.5rem] leading-none font-black">
                        {markText}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <button
                ref={showButton}
                type="button"
                className="lens-button"
                disabled={!qr}
                aria-label={qr ? "Show QR code" : "QR code, ready once the card is saved"}
                style={{
                  backgroundColor: theme.chipBg,
                  borderColor: theme.panelBorder,
                  color: theme.isLightPanel ? "#f8fafc" : theme.panelInk,
                }}
                onClick={() => turn(true)}
              >
                <Icon name="qrCode" className="size-4.5" strokeWidth={2.1} />
                <span>{qr ? "Flip QR" : "QR pending"}</span>
              </button>
            </div>

            {/* Name, role, company */}
            <div className="min-w-0 wrap-anywhere">
              <Name
                className={`font-heading leading-[1.05] font-extrabold tracking-[-0.028em] text-balance ${nameSize(card.name)}`}
                style={{ color: theme.panelInk }}
              >
                {card.name}
              </Name>
              {(card.title || card.company) && (
                <p
                  className="mt-1.5 text-[0.9375rem] leading-snug font-medium @[28rem]:text-[1.0625rem]"
                  style={{ color: theme.panelMutedInk }}
                >
                  {card.title}
                  {card.title && card.company && " · "}
                  {card.company && (
                    <span className="font-bold" style={{ color: theme.panelInk }}>
                      {card.company}
                    </span>
                  )}
                </p>
              )}
            </div>

            {/* Terminal connection line */}
            <p
              className="font-mono text-[0.8125rem] leading-snug font-medium tracking-[-0.015em] break-all @[28rem]:text-[0.875rem]"
              style={{ color: theme.panelInk }}
            >
              {command.slice(0, -1)}
              <span className="ecard-cursor">_</span>
            </p>

            {/* TEL / MAIL / IN contact chips */}
            {chips.length > 0 && (
              <ul className="space-y-2">
                {chips.map(({ tag, label, value, isEmail }) => (
                  <li key={tag} className="flex min-w-0 items-center gap-2.5">
                    <span
                      className="inline-flex w-[3.25rem] shrink-0 items-center justify-center rounded-[7px] py-1 font-mono text-[0.6875rem] leading-none font-bold tracking-[0.06em] uppercase"
                      style={{
                        backgroundColor: theme.chipBg,
                        color: theme.chipInk,
                      }}
                    >
                      {tag}
                    </span>
                    <span className="min-w-0 text-[0.875rem] leading-tight font-semibold wrap-anywhere @[28rem]:text-[0.9375rem]">
                      <span className="sr-only">{label}: </span>
                      {isEmail ? <EmailText email={value} /> : value}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            {!qr && (
              <p className="font-mono text-[0.75rem] leading-snug" style={{ color: theme.panelMutedInk }}>
                QR code ready once the card is saved
              </p>
            )}
          </div>

          {/* PCB circuit traces anchored along the bottom */}
          <CircuitTraces stroke={theme.traceStroke} />

          <div
            className="relative z-10 flex items-center justify-between gap-4 border-t pt-2.5 font-mono text-[0.75rem] font-medium"
            style={{ borderColor: theme.panelBorder, color: theme.panelMutedInk }}
          >
            <span className="truncate">/c/{card.slug}</span>
            <span className="shrink-0 font-heading font-extrabold tracking-[-0.02em]" style={{ color: theme.panelInk }}>
              LeadLens
            </span>
          </div>
        </article>

        {/* Back face: matte black framing a large high-contrast brand-tinted QR square */}
        <div
          aria-label={`QR code for ${card.name}`}
          className="visiting-card-face visiting-card-back flex flex-col items-center justify-center gap-4 bg-[#0b0a09] px-5 py-6 text-[#f5f7f0] @[28rem]:gap-5 @[28rem]:px-7 @[28rem]:py-7"
          style={{
            borderColor: `${theme.qrCaptionInk}66`,
            boxShadow: cardShadow,
          }}
          inert={!isTurned}
        >
          {/* Corner registration brackets */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-3 left-3 size-3.5 border-t border-l"
            style={{ borderColor: `${theme.qrCaptionInk}66` }}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute right-3 bottom-3 size-3.5 border-r border-b"
            style={{ borderColor: `${theme.qrCaptionInk}66` }}
          />

          {qr && (
            <div
              className="w-[min(68%,16.5rem)] overflow-hidden rounded-[12px] p-2 @[28rem]:w-[min(64%,17.5rem)]"
              style={{ backgroundColor: theme.qrBg }}
            >
              <svg
                role="img"
                aria-label={`QR code of ${url}`}
                viewBox={`0 0 ${qr.size} ${qr.size}`}
                className="block size-full"
                shapeRendering="crispEdges"
              >
                <path d={qr.path} fill={theme.qrInk} />
              </svg>
            </div>
          )}

          <p
            className="flex items-center gap-2 font-mono text-[0.8125rem] font-medium tracking-[0.04em]"
            style={{ color: theme.qrCaptionInk }}
          >
            <span
              aria-hidden="true"
              className="inline-block size-1.5 shrink-0"
              style={{ backgroundColor: theme.qrCaptionInk }}
            />
            <span>visit our website_</span>
          </p>

          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              className="card-button"
              style={{ borderColor: `${theme.qrCaptionInk}55` }}
              onClick={() => qr && saveQrImage(qr, card.slug).catch(() => setSaveFailed(true))}
            >
              <Icon name="download" className="size-4.5" strokeWidth={2} />
              Save image
            </button>
            <button
              ref={hideButton}
              type="button"
              className="card-button"
              style={{
                backgroundColor: theme.qrCaptionInk,
                borderColor: theme.qrCaptionInk,
                color: "#0b0a09",
              }}
              onClick={() => turn(false)}
            >
              <Icon name="rotateCw" className="size-4.5" strokeWidth={2.2} />
              Turn back
            </button>
          </div>

          {saveFailed && (
            <p role="alert" className="text-[0.8125rem] font-semibold text-[#f5b841]">
              Not saved. Take a screenshot instead.
            </p>
          )}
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

/** Three crisp PCB circuit traces rising from the bottom-right edge to hollow circular pads. */
function CircuitTraces({ stroke }: { stroke: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 420 56"
      preserveAspectRatio="xMaxYMax meet"
      className="pointer-events-none absolute right-0 bottom-9 left-0 h-12 w-full opacity-90 @[28rem]:bottom-10 @[28rem]:h-13"
      fill="none"
    >
      <path
        d="M420 18 H210 L196 10 H86"
        stroke={stroke}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="80" cy="10" r="4.5" stroke={stroke} strokeWidth="2" />

      <path
        d="M420 34 H260 L244 26 H124"
        stroke={stroke}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="118" cy="26" r="4.5" stroke={stroke} strokeWidth="2" />

      <path
        d="M420 46 H286 L274 40 H164"
        stroke={stroke}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="158" cy="40" r="4.5" stroke={stroke} strokeWidth="2" />
    </svg>
  );
}

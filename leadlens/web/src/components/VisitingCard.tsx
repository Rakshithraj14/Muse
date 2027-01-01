import type { PublicCard } from "@leadlens/shared";
import { useMemo } from "react";
import {
  deriveCardTheme,
  linkedinHandle,
  safeLogoSrc,
  terminalLine,
} from "../core/card-theme";
import { personInitials } from "../core/lead-actions";
import { qrShape } from "../core/qr-shape";
import { Icon } from "./Icon";

/** Sized by the card's own width, and smaller for long names instead of a cut-off end. */
function nameSize(name: string): string {
  if (name.length > 36) return "text-[clamp(1.125rem,3.6cqi,1.45rem)]";
  if (name.length > 18) return "text-[clamp(1.25rem,4.4cqi,1.7rem)]";
  return "text-[clamp(1.5rem,5.4cqi,2.05rem)]";
}

interface VisitingCardProps {
  card: PublicCard;
  /** Where the QR code leads, or null while there is nothing to open yet. */
  url: string | null;
  nameAs?: "h1" | "p";
}

/**
 * Split digital visiting card matching the user's original orange/dark reference design:
 * left brand-colour panel with logo, identity, terminal command, TEL/MAIL/IN chips, and PCB traces;
 * right matte-black panel framing a high-contrast QR square with `visit our website_`.
 */
export function VisitingCard({ card, url, nameAs: Name = "h1" }: VisitingCardProps) {
  const theme = useMemo(() => deriveCardTheme(card.brandColor), [card.brandColor]);
  const qr = useMemo(() => (url ? qrShape(url) : null), [url]);
  const logoSrc = useMemo(() => safeLogoSrc(card.logoUrl), [card.logoUrl]);
  const command = useMemo(() => terminalLine(card), [card.name, card.website, card.email, card.company]);
  const inHandle = linkedinHandle(card.linkedin);

  const chips: Array<{ tag: string; label: string; value: string; isEmail?: boolean }> = [];
  if (card.phone.trim()) chips.push({ tag: "TEL", label: "Phone", value: card.phone.trim() });
  if (card.email.trim()) chips.push({ tag: "MAIL", label: "Email", value: card.email.trim(), isEmail: true });
  if (inHandle) chips.push({ tag: "IN", label: "LinkedIn", value: inHandle });

  const markText = (card.company.trim() || card.name.trim()).slice(0, 1).toUpperCase() || personInitials(card.name);

  return (
    <div className="@container">
      <article
        aria-label={`Visiting card for ${card.name}`}
        className="ecard-shell relative grid overflow-hidden rounded-[20px] border @[28rem]:grid-cols-[1.36fr_1fr]"
        style={{
          borderColor: theme.panelBorder,
          boxShadow: `0 22px 48px -24px rgb(0 0 0 / 0.8), 0 0 42px -18px ${theme.base}55`,
        }}
      >
        {/* Left panel: brand-colour surface with logo, identity, terminal line, chips, and circuit traces */}
        <div
          className="relative flex min-w-0 flex-col justify-between px-5 pt-5 pb-12 @[28rem]:px-6 @[28rem]:pt-6 @[28rem]:pb-14"
          style={{
            background: theme.panelGradient,
            color: theme.panelInk,
          }}
        >
          {/* Subtle top-left registration bracket */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-3 left-3 size-3.5 border-t border-l"
            style={{ borderColor: theme.cornerMarkInk }}
          />

          <div className="relative z-10 space-y-4">
            {/* Company logo or monogram badge */}
            <div
              className="flex size-12 items-center justify-center overflow-hidden rounded-[13px] border @[28rem]:size-13"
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
                />
              ) : (
                <span aria-hidden="true" className="font-heading text-[1.45rem] leading-none font-black">
                  {markText}
                </span>
              )}
            </div>

            {/* Name, role, company */}
            <div className="min-w-0 wrap-anywhere">
              <Name
                className={`font-heading leading-[1.06] font-extrabold tracking-[-0.028em] text-balance ${nameSize(card.name)}`}
                style={{ color: theme.panelInk }}
              >
                {card.name}
              </Name>
              {card.title && (
                <p
                  className="mt-1 text-[0.875rem] leading-snug font-medium @[28rem]:text-[0.9375rem]"
                  style={{ color: theme.panelMutedInk }}
                >
                  {card.title}
                </p>
              )}
              {card.company && (
                <p className="mt-0.5 text-[0.9375rem] leading-snug font-bold @[28rem]:text-[1rem]">
                  {card.company}
                </p>
              )}
            </div>

            {/* Terminal connection line */}
            <p
              className="font-mono text-[0.75rem] leading-snug font-medium tracking-[-0.015em] break-all @[28rem]:text-[0.8125rem]"
              style={{ color: theme.panelInk }}
            >
              {command.slice(0, -1)}
              <span className="ecard-cursor">_</span>
            </p>

            {/* TEL / MAIL / IN contact chips */}
            {chips.length > 0 && (
              <ul className="space-y-2 pt-0.5">
                {chips.map(({ tag, label, value, isEmail }) => (
                  <li key={tag} className="flex min-w-0 items-center gap-2.5">
                    <span
                      className="inline-flex w-[3rem] shrink-0 items-center justify-center rounded-[7px] py-1 font-mono text-[0.65rem] leading-none font-bold tracking-[0.06em] uppercase @[28rem]:w-[3.25rem] @[28rem]:text-[0.6875rem]"
                      style={{
                        backgroundColor: theme.chipBg,
                        color: theme.chipInk,
                      }}
                    >
                      {tag}
                    </span>
                    <span className="min-w-0 text-[0.8125rem] leading-tight font-semibold wrap-anywhere @[28rem]:text-[0.875rem]">
                      <span className="sr-only">{label}: </span>
                      {isEmail ? <EmailText email={value} /> : value}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* PCB circuit traces anchored to the bottom seam */}
          <CircuitTraces stroke={theme.traceStroke} />
        </div>

        {/* Right panel: matte black background framing the large brand-tinted QR square */}
        <div className="flex flex-col items-center justify-center gap-3.5 bg-[#0b0a09] px-6 py-7 @[28rem]:gap-4 @[28rem]:p-6">
          {qr ? (
            <div
              className="w-full max-w-[13.5rem] overflow-hidden rounded-[6px] @[28rem]:max-w-[15rem]"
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
          ) : (
            <div
              className="flex aspect-square w-full max-w-[13rem] flex-col items-center justify-center gap-2.5 rounded-[12px] border border-dashed px-4 text-center @[28rem]:max-w-[14rem]"
              style={{
                borderColor: `${theme.qrCaptionInk}66`,
                color: theme.qrCaptionInk,
              }}
            >
              <Icon name="qrCode" className="size-10 opacity-75" strokeWidth={1.7} />
              <p className="font-mono text-[0.75rem] leading-snug">
                QR code ready once the card is saved
              </p>
            </div>
          )}

          <p
            className="flex items-center gap-2 font-mono text-[0.75rem] font-medium tracking-[0.04em] @[28rem]:text-[0.8125rem]"
            style={{ color: theme.qrCaptionInk }}
          >
            <span
              aria-hidden="true"
              className="inline-block size-1.5 shrink-0"
              style={{ backgroundColor: theme.qrCaptionInk }}
            />
            <span>visit our website_</span>
          </p>
        </div>
      </article>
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

/** Three crisp PCB circuit traces extending from the center seam to hollow circular pads. */
function CircuitTraces({ stroke }: { stroke: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 360 54"
      preserveAspectRatio="xMaxYMax slice"
      className="pointer-events-none absolute right-0 bottom-0 left-0 h-12 w-full @[28rem]:h-14"
      fill="none"
    >
      <path
        d="M360 16 H148 L134 8 H28"
        stroke={stroke}
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="22" cy="8" r="5" stroke={stroke} strokeWidth="2.1" />

      <path
        d="M360 32 H198 L182 24 H64"
        stroke={stroke}
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="58" cy="24" r="5" stroke={stroke} strokeWidth="2.1" />

      <path
        d="M360 44 H222 L210 38 H102"
        stroke={stroke}
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="96" cy="38" r="5" stroke={stroke} strokeWidth="2.1" />
    </svg>
  );
}

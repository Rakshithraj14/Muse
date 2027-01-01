import type { PublicCard } from "@leadlens/shared";
import { useState, type ReactNode } from "react";
import { calendlyHref, linkedinHref } from "../core/card-theme";
import { contactLinks, introMessage, introSubject } from "../core/lead-actions";
import { qrShape } from "../core/qr-shape";
import { saveQrImage } from "../qr-image";
import { EmailAction } from "./EmailAction";
import { Icon } from "./Icon";
import { SocialIcon } from "./SocialIcon";
import { VisitingCard } from "./VisitingCard";
import { WebsiteLink } from "./WebsiteLink";

interface CardProfileProps {
  card: PublicCard;
  /** Where its QR code leads, or null while the card is not online. */
  url: string | null;
  /** The name is the title of the public page, but not of the owner's settings. */
  nameAs?: "h1" | "p";
  /** Goes right below the card. */
  children?: ReactNode;
}

/** The card with everything on it. The public page and the owner's preview both show exactly this. */
export function CardProfile({ card, url, nameAs, children }: CardProfileProps) {
  const [qrFailed, setQrFailed] = useState(false);

  async function downloadQr() {
    if (!url) return;
    try {
      setQrFailed(false);
      await saveQrImage(qrShape(url), card.slug);
    } catch {
      setQrFailed(true);
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      <VisitingCard card={card} url={url} nameAs={nameAs} />
      {children}
      <ContactTiles card={card} onSaveQr={url ? downloadQr : undefined} />
      {qrFailed && (
        <p role="alert" className="px-1 text-[0.8125rem] font-semibold text-warning">
          Could not save QR image. Take a screenshot instead.
        </p>
      )}
      {card.bio && (
        <p className="px-1 pt-1 text-[1.0625rem] leading-relaxed whitespace-pre-line wrap-anywhere">{card.bio}</p>
      )}
    </div>
  );
}

function ContactTiles({ card, onSaveQr }: { card: PublicCard; onSaveQr?: () => void }) {
  const { call, whatsapp } = contactLinks(card);
  const linkedin = linkedinHref(card.linkedin);
  const calendly = calendlyHref(card.calendly);
  const map =
    card.location && `https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query: card.location })}`;
  const external = { target: "_blank", rel: "noopener noreferrer" };
  return (
    <div
      role="group"
      aria-label={`Contact ${card.name}`}
      className="grid grid-cols-3 gap-1.5 empty:hidden sm:grid-cols-4 sm:gap-2"
    >
      {calendly && (
        <a href={calendly} {...external} className="action-tile">
          <Icon name="calendar" className="size-5" strokeWidth={2} />
          Book call
        </a>
      )}
      {linkedin && (
        <a href={linkedin} {...external} className="action-tile">
          <Icon name="linkedin" className="size-5" strokeWidth={2} />
          LinkedIn
        </a>
      )}
      {call && (
        <a href={call} className="action-tile">
          <Icon name="phone" className="size-5" strokeWidth={2} />
          Call
        </a>
      )}
      {whatsapp && (
        // Without the usual message, which is written for someone the user has met.
        <a href={`https://wa.me${new URL(whatsapp).pathname}`} {...external} className="action-tile">
          <SocialIcon platform="whatsapp" className="size-5" />
          WhatsApp
        </a>
      )}
      <EmailAction
        draft={{ to: card.email, subject: introSubject(), body: introMessage(card.name) }}
        className="action-tile"
      >
        <Icon name="mail" className="size-5" strokeWidth={2} />
        Email
      </EmailAction>
      <WebsiteLink website={card.website} company={card.company} className="action-tile">
        <Icon name="globe" className="size-5" strokeWidth={2} />
        Website
      </WebsiteLink>
      {map && (
        <a href={map} {...external} className="action-tile">
          <Icon name="mapPin" className="size-5" strokeWidth={2} />
          Map
        </a>
      )}
      {onSaveQr && (
        <button type="button" className="action-tile" onClick={onSaveQr}>
          <Icon name="download" className="size-5" strokeWidth={2} />
          Save QR
        </button>
      )}
    </div>
  );
}

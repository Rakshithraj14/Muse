import { useEffect, useState } from "react";
import {
  canUseNativeShare,
  redditShareUrl,
  telegramShareUrl,
  whatsappShareUrl,
} from "../core/social";
import { Icon } from "./Icon";
import { SocialIcon } from "./SocialIcon";

export interface ShareBarProps {
  /** Short title used for Reddit submissions and the native Web Share sheet. */
  title: string;
  /** Prefilled message text accompanying the link (or standalone lead details). */
  message: string;
  /** Canonical URL to share. Omit when sharing plain-text lead contact details. */
  url?: string;
  /** Include Reddit link submission button. Defaults to false for private card/lead shares. */
  includeReddit?: boolean;
  /** Leave WhatsApp out, for leads on the Free plan. */
  hideWhatsapp?: boolean;
  /** Render compact buttons suited for cards, drawers, and lead rows. */
  compact?: boolean;
  /** Use always-dark button styling when placed inside the dark visiting card surface. */
  onDarkCard?: boolean;
  /** Custom label for the copy button. */
  copyLabel?: string;
  /** Optional ARIA label for the button group. */
  ariaLabel?: string;
}

/** Reusable share actions: WhatsApp, Telegram, optional Reddit, Copy, and native Web Share API. */
export function ShareBar({
  title,
  message,
  url = "",
  includeReddit = false,
  hideWhatsapp = false,
  compact = false,
  onDarkCard = false,
  copyLabel,
  ariaLabel = "Share options",
}: ShareBarProps) {
  const [status, setStatus] = useState<"idle" | "copied" | "copy-error" | "share-error">("idle");
  const supportsNative = canUseNativeShare();
  const hasUrl = Boolean(url.trim());
  const resolvedCopyLabel = copyLabel ?? (hasUrl ? "Copy link" : "Copy details");
  const copyValue = hasUrl ? url.trim() : message.trim();

  useEffect(() => {
    if (status === "idle") return;
    const timer = window.setTimeout(() => setStatus("idle"), 2400);
    return () => window.clearTimeout(timer);
  }, [status]);

  async function copy() {
    if (!copyValue) return;
    if (!navigator.clipboard?.writeText) {
      setStatus("copy-error");
      return;
    }
    try {
      await navigator.clipboard.writeText(copyValue);
      setStatus("copied");
    } catch {
      setStatus("copy-error");
    }
  }

  async function nativeShare() {
    if (!supportsNative) return;
    try {
      await navigator.share({
        title,
        text: message,
        ...(hasUrl ? { url: url.trim() } : {}),
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setStatus("share-error");
    }
  }

  const buttonClass = onDarkCard
    ? "card-button min-h-11 w-full px-3.5 text-[0.8125rem] sm:w-auto"
    : compact
      ? "btn min-h-11 w-full px-3.5 text-[0.8125rem] sm:w-auto"
      : "btn min-h-11 w-full px-4 text-[0.875rem] sm:w-auto";

  const iconClass = compact || onDarkCard ? "size-4" : "size-4.5";

  const waColor = onDarkCard ? "text-[#4de082]" : "text-(--brand-whatsapp)";
  const tgColor = onDarkCard ? "text-[#5ec8ff]" : "text-(--brand-telegram)";
  const redditColor = onDarkCard ? "text-[#ff7b47]" : "text-(--brand-reddit)";
  const buttonCount = (hideWhatsapp ? 2 : 3) + (includeReddit && hasUrl ? 1 : 0) + (supportsNative ? 1 : 0);
  const lastSpan = buttonCount % 2 === 1 ? "col-span-2 sm:col-span-1" : "";

  return (
    <div className="space-y-2">
      <div
        role="group"
        aria-label={ariaLabel}
        className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center"
      >
        {!hideWhatsapp && (
          <a
            href={whatsappShareUrl(message, url)}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonClass}
          >
            <SocialIcon platform="whatsapp" className={`${iconClass} ${waColor}`} />
            <span>WhatsApp</span>
          </a>
        )}

        <a
          href={telegramShareUrl(message, url)}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonClass}
        >
          <SocialIcon platform="telegram" className={`${iconClass} ${tgColor}`} />
          <span>Telegram</span>
        </a>

        {includeReddit && hasUrl && (
          <a
            href={redditShareUrl(title, url)}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonClass}
          >
            <SocialIcon platform="reddit" className={`${iconClass} ${redditColor}`} />
            <span>Reddit</span>
          </a>
        )}

        <button
          type="button"
          onClick={copy}
          className={`${buttonClass} ${!supportsNative ? lastSpan : ""}`}
        >
          <Icon
            name={status === "copied" ? "check" : "copy"}
            className={`${iconClass} ${
              status === "copied"
                ? onDarkCard
                  ? "text-[#5ee69c]"
                  : "text-success"
                : onDarkCard
                  ? "text-[#c8f135]"
                  : "text-accent-text"
            }`}
            strokeWidth={2}
          />
          <span>{status === "copied" ? "Copied" : resolvedCopyLabel}</span>
        </button>

        {supportsNative && (
          <button type="button" onClick={nativeShare} className={`${buttonClass} ${lastSpan}`}>
            <Icon
              name="share"
              className={`${iconClass} ${onDarkCard ? "text-[#c8f135]" : "text-accent-text"}`}
              strokeWidth={2}
            />
            <span>Share</span>
          </button>
        )}
      </div>

      {status === "copied" && (
        <p role="status" className="sr-only">
          {hasUrl ? "Link copied to clipboard." : "Details copied to clipboard."}
        </p>
      )}
      {status === "copy-error" && (
        <p
          role="alert"
          className={`text-[0.8125rem] font-semibold ${onDarkCard ? "text-[#f5b841]" : "text-warning"}`}
        >
          Could not copy automatically. Copy it manually from your browser.
        </p>
      )}
      {status === "share-error" && (
        <p
          role="alert"
          className={`text-[0.8125rem] font-semibold ${onDarkCard ? "text-[#f5b841]" : "text-warning"}`}
        >
          Share sheet could not open. Try {hideWhatsapp ? "Telegram" : "WhatsApp, Telegram,"} or Copy.
        </p>
      )}
    </div>
  );
}

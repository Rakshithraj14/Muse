import { useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  buildEmailUrl,
  EMAIL_CLIENT_OPTIONS,
  emailClientOption,
  type EmailClient,
  type EmailDraft,
} from "../core/email-client";
import { setEmailClient } from "../email-client";
import { Icon } from "./Icon";

const BADGE_STYLE: Record<EmailClient, string> = {
  gmail: "bg-[#c5221f] text-white",
  outlook: "bg-[#0f6cbd] text-white",
  yahoo: "bg-[#5f01d1] text-white",
  mailto: "border border-avatar-border bg-avatar-bg text-lime-frame",
};

/** Compact brand monogram or icon used in the chooser sheet and Settings selector. */
export function EmailClientBadge({ client, className = "size-11" }: { client: EmailClient; className?: string }) {
  if (client === "mailto") {
    return (
      <span
        aria-hidden="true"
        className={`flex shrink-0 items-center justify-center rounded-[14px] ${BADGE_STYLE.mailto} ${className}`}
      >
        <Icon name="mail" className="size-5" strokeWidth={2} />
      </span>
    );
  }
  const letter = emailClientOption(client).badge;
  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center rounded-[14px] font-heading text-[1.125rem] font-extrabold ${BADGE_STYLE[client]} ${className}`}
    >
      {letter}
    </span>
  );
}

interface EmailChooserSheetProps {
  draft: EmailDraft;
  onClose: () => void;
  onChosen?: (client: EmailClient) => void;
}

/** Pure option list rendered inside EmailChooserSheet (exported for markup tests). */
export function EmailChooserOptions({
  draft,
  onSelect,
}: {
  draft: EmailDraft;
  onSelect: (client: EmailClient) => void;
}) {
  return (
    <ul className="space-y-2.5">
      {EMAIL_CLIENT_OPTIONS.map((option) => {
        const href = buildEmailUrl(option.value, draft);
        if (!href) return null;
        return (
          <li key={option.value}>
            <a
              href={href}
              {...(option.isWebmail ? { target: "_blank", rel: "noopener noreferrer" } : {})}
              onClick={() => onSelect(option.value)}
              className="group flex min-h-16 w-full items-center gap-3.5 rounded-[18px] border border-hairline bg-panel-subtle px-3.5 py-2.5 text-left transition-[background-color,border-color,transform] duration-150 hover:border-accent-text/60 hover:bg-pill active:scale-[0.985]"
            >
              <EmailClientBadge client={option.value} />
              <span className="min-w-0 flex-1">
                <span className="block font-heading text-[1.0625rem] leading-tight font-extrabold text-text">
                  {option.label}
                </span>
                <span className="mt-0.5 block text-[0.8125rem] font-medium text-muted">
                  {option.description}
                </span>
              </span>
              <Icon
                name={option.isWebmail ? "externalLink" : "arrowRight"}
                className="size-4.5 text-muted transition-colors group-hover:text-accent-text"
                strokeWidth={2}
              />
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** Bottom-docked chooser shown the first time the user taps Email before picking a preferred app. */
export function EmailChooserSheet({ draft, onClose, onChosen }: EmailChooserSheetProps) {
  const id = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  function select(client: EmailClient) {
    setEmailClient(client);
    onChosen?.(client);
    onClose();
  }

  return createPortal(
    <dialog
      ref={dialogRef}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-desc`}
      className="sheet"
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h2 id={`${id}-title`} className="text-[1.375rem] leading-tight">
              Choose your email app
            </h2>
            <p id={`${id}-desc`} className="text-[0.875rem] text-muted wrap-anywhere">
              To {draft.to.trim()}
            </p>
          </div>
          <button
            type="button"
            className="icon-btn -mt-1 -mr-1"
            aria-label="Close email app chooser"
            onClick={onClose}
          >
            <Icon name="x" className="size-4.5" strokeWidth={2.2} />
          </button>
        </div>

        <EmailChooserOptions draft={draft} onSelect={select} />

        <div className="space-y-2.5 pt-0.5">
          <p className="text-center text-[0.8125rem] font-medium text-muted">
            Saved for next time. Change it anytime in Settings.
          </p>
          <button type="button" className="btn btn-quiet w-full" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}

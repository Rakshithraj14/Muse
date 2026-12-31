import { useState, type ReactNode } from "react";
import { buildEmailUrl, type EmailDraft } from "../core/email-client";
import { useEmailClient } from "../email-client";
import { EmailChooserSheet } from "./EmailChooserSheet";

interface EmailActionProps {
  draft: EmailDraft;
  className?: string;
  ariaLabel?: string;
  title?: string;
  children: ReactNode;
}

/**
 * Reusable Email trigger used across lead cards, detail screens, and visiting cards.
 * Opens the chooser sheet on first click; afterwards links straight to the saved app.
 */
export function EmailAction({
  draft,
  className = "",
  ariaLabel,
  title,
  children,
}: EmailActionProps) {
  const preferred = useEmailClient();
  const [chooserOpen, setChooserOpen] = useState(false);

  if (!draft.to.trim()) return null;

  if (preferred) {
    const href = buildEmailUrl(preferred, draft);
    if (!href) return null;
    const isWebmail = preferred !== "mailto";
    return (
      <a
        href={href}
        className={className}
        aria-label={ariaLabel}
        title={title}
        {...(isWebmail ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      >
        {children}
      </a>
    );
  }

  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={ariaLabel}
        title={title}
        aria-haspopup="dialog"
        onClick={() => setChooserOpen(true)}
      >
        {children}
      </button>
      {chooserOpen && (
        <EmailChooserSheet draft={draft} onClose={() => setChooserOpen(false)} />
      )}
    </>
  );
}

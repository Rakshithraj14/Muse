import { useState, type MouseEvent, type ReactNode } from "react";
import { websiteSearchUrl } from "../core/find-website";
import { websiteUrl } from "../core/lead-actions";
import { openWebsite } from "../open-website";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";

interface WebsiteLinkProps {
  website: string;
  company: string;
  className?: string;
  ariaLabel?: string;
  title?: string;
  children: ReactNode;
}

/** Opens a website with or without "www.", whichever works, and offers a search when neither does. */
export function WebsiteLink({ website, company, className, ariaLabel, title, children }: WebsiteLinkProps) {
  const [isSilent, setIsSilent] = useState(false);
  const href = websiteUrl(website);
  if (!href) return null;

  function open(event: MouseEvent) {
    // Someone asking for a background tab or a new window gets exactly that.
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const opening = openWebsite(website);
    if (!opening) return;
    event.preventDefault();
    void opening.then((didOpen) => setIsSilent(!didOpen));
  }

  return (
    <>
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={className}
        aria-label={ariaLabel}
        title={title}
        onClick={open}
      >
        {children}
      </a>
      {isSilent && (
        <Sheet
          title="Could not reach this website"
          description={`${new URL(href).host} may be misspelled, slow or down.`}
          onClose={() => setIsSilent(false)}
        >
          <WebsiteChoices href={href} searchUrl={websiteSearchUrl(company, website)} onChoose={() => setIsSilent(false)} />
        </Sheet>
      )}
    </>
  );
}

interface WebsiteChoicesProps {
  href: string;
  searchUrl: string;
  onChoose: () => void;
}

/** What to do about a silent website (exported for markup tests). */
export function WebsiteChoices({ href, searchUrl, onChoose }: WebsiteChoicesProps) {
  return (
    <div className="space-y-2.5">
      <a href={searchUrl} target="_blank" rel="noopener noreferrer" className="btn btn-primary w-full" onClick={onChoose}>
        <Icon name="search" className="size-4.5" strokeWidth={2.2} />
        Search Google instead
      </a>
      <a href={href} target="_blank" rel="noopener noreferrer" className="btn btn-quiet w-full" onClick={onChoose}>
        Open it anyway
      </a>
    </div>
  );
}

import type { PublicCard } from "@leadlens/shared";
import { useEffect, useState, type ReactNode } from "react";
import { CardLeadForm } from "../components/CardLeadForm";
import { EmailAction } from "../components/EmailAction";
import { Icon, type IconName } from "../components/Icon";
import { Logo } from "../components/Logo";
import { ShareBar } from "../components/ShareBar";
import { VisitingCard } from "../components/VisitingCard";
import { WebsiteLink } from "../components/WebsiteLink";
import { cardUrl } from "../core/card-link";
import { contactLinks, greetingName, introMessage, introSubject, websiteUrl } from "../core/lead-actions";
import { cardShareMessage } from "../core/social";
import { ApiClient, ApiError } from "../core/sync/api-client";
import { readApiUrl } from "../core/sync/config";
import { toVcard, vcardFileName } from "../core/vcard";
import { download } from "../download";

const apiUrl = readApiUrl(import.meta.env);
const api = apiUrl ? new ApiClient(apiUrl) : null;

type Result = { kind: "loading" | "missing" | "failed" } | { kind: "ready"; card: PublicCard };

/** Somebody's e-visiting card, for anyone who scans its QR code. Needs no account. */
export function CardView({ slug }: { slug: string }) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result>({ kind: "loading" });

  useEffect(() => {
    let isCurrent = true;
    setResult({ kind: "loading" });
    loadCard(slug).then((loaded) => isCurrent && setResult(loaded));
    return () => {
      isCurrent = false;
    };
  }, [slug, attempt]);

  useEffect(() => {
    if (result.kind === "loading") return;
    const card = result.kind === "ready" ? result.card : null;
    document.title = card ? [card.name, card.company].filter(Boolean).join(", ") : "Visiting card";

    const existingCanonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    const previousCanonical = existingCanonical?.getAttribute("href") ?? null;
    if (card?.isListed) {
      const canonical = existingCanonical ?? document.createElement("link");
      canonical.rel = "canonical";
      canonical.href = cardUrl(window.location.origin, card.slug);
      if (!existingCanonical) document.head.append(canonical);
      return () => {
        if (existingCanonical && previousCanonical) existingCanonical.href = previousCanonical;
        else canonical.remove();
      };
    }

    existingCanonical?.remove();
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex";
    document.head.append(robots);
    return () => {
      robots.remove();
      if (existingCanonical && previousCanonical) {
        existingCanonical.href = previousCanonical;
        document.head.append(existingCanonical);
      }
    };
  }, [result]);

  return (
    <div className="flex min-h-dvh flex-col px-4 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6 sm:pt-12">
      <main className="mx-auto w-full max-w-[66rem] flex-1">
        {result.kind === "ready" ? (
          <CardDetails card={result.card} />
        ) : result.kind === "loading" ? (
          <Loading />
        ) : result.kind === "missing" ? (
          <Notice title="There is no card here">
            <p>The link may be mistyped, or the owner has taken the card down. Ask them for a new one.</p>
          </Notice>
        ) : (
          <Notice title="This card did not load">
            <p>Check your connection and try again.</p>
            <button type="button" className="btn btn-primary" onClick={() => setAttempt(attempt + 1)}>
              <Icon name="rotateCw" className="size-4.5" strokeWidth={2.2} />
              Try again
            </button>
          </Notice>
        )}
      </main>
      <footer className="mx-auto flex w-full max-w-[66rem] items-center justify-center pt-12">
        <a
          href="/"
          aria-label="Made with LeadLens"
          className="flex items-center gap-3 rounded-full px-3 py-2 text-[0.8125rem] font-semibold text-muted transition-opacity hover:opacity-85"
        >
          Made with <Logo />
        </a>
      </footer>
    </div>
  );
}

async function loadCard(slug: string): Promise<Result> {
  if (!api) {
    console.error("Cards cannot be shown: VITE_API_URL is missing or invalid.");
    return { kind: "failed" };
  }
  try {
    return { kind: "ready", card: await api.publicCard(slug) };
  } catch (error) {
    return { kind: error instanceof ApiError && error.status === 404 ? "missing" : "failed" };
  }
}

function CardDetails({ card }: { card: PublicCard }) {
  const [isSaved, setIsSaved] = useState(false);
  const owner = greetingName(card.name);
  const url = cardUrl(window.location.origin, card.slug);
  const cardTitle = [card.name, card.company].filter(Boolean).join(", ") || "Visiting card";

  function saveContact() {
    download(new Blob([toVcard(card)], { type: "text/vcard;charset=utf-8" }), vcardFileName(card.name));
    setIsSaved(true);
  }

  return (
    <div
      className={
        card.leadForm
          ? "grid items-start gap-6 lg:grid-cols-[1.08fr_1fr] lg:gap-10"
          : "mx-auto max-w-[34rem]"
      }
    >
      <div className="fade min-w-0 space-y-5 lg:sticky lg:top-12">
        <VisitingCard card={card} url={url} />
        <div className="space-y-3">
          <button type="button" className="btn btn-primary min-h-14 w-full text-[1.0625rem]" onClick={saveContact}>
            <Icon name={isSaved ? "check" : "userPlus"} className="size-5" strokeWidth={2.2} />
            {isSaved ? "Contact file saved" : "Save contact"}
          </button>
          {isSaved && (
            <p role="status" className="text-center text-[0.875rem] font-medium text-muted">
              Open the downloaded file to add {owner} to your contacts.
            </p>
          )}
          <div className="panel space-y-2.5 p-4">
            <p className="text-[0.75rem] font-bold tracking-[0.04em] text-muted uppercase">
              Share this card
            </p>
            <ShareBar
              title={cardTitle}
              message={cardShareMessage({ name: card.name, company: card.company })}
              url={url}
              compact
              ariaLabel="Share visiting card"
            />
          </div>
        </div>
        {card.bio && <p className="px-1 text-[1.0625rem] leading-relaxed whitespace-pre-line wrap-anywhere">{card.bio}</p>}
        <ContactList card={card} />
      </div>
      {card.leadForm && api && <CardLeadForm api={api} slug={card.slug} owner={owner} />}
    </div>
  );
}

function ContactList({ card }: { card: PublicCard }) {
  const links = contactLinks(card);
  const map = card.location && `https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query: card.location })}`;
  const rows: Array<{ icon: IconName; label: string; text: string; href: string | null }> = [
    { icon: "phone", label: "Call", text: card.phone, href: links.call },
    { icon: "mail", label: "Email", text: card.email, href: links.email },
    { icon: "globe", label: "Website", text: card.website.replace(/^https?:\/\/|\/$/gi, ""), href: websiteUrl(card.website) },
    { icon: "mapPin", label: "Map", text: card.location, href: map },
  ];
  const shown = rows.filter(({ text }) => text);
  if (shown.length === 0) return null;

  return (
    <ul className="divide-y divide-hairline overflow-hidden rounded-[26px] border border-hairline bg-panel">
      {shown.map(({ icon, label, text, href }) => (
        <li key={label} className="flex items-center">
          {icon === "mail" ? (
            <EmailAction
              draft={{
                to: card.email,
                subject: introSubject(),
                body: introMessage(card.name),
              }}
              className="flex min-h-15 min-w-0 flex-1 cursor-pointer items-center gap-3.5 py-3 pr-3 pl-5 text-left -outline-offset-3 transition-colors hover:bg-panel-subtle"
            >
              <Icon name={icon} className="size-5 text-accent-text" strokeWidth={2} />
              <span className="sr-only">{label}: </span>
              <span className="min-w-0 font-semibold text-text wrap-anywhere">{text}</span>
            </EmailAction>
          ) : icon === "globe" && href ? (
            <WebsiteLink
              website={card.website}
              company={card.company}
              className="flex min-h-15 min-w-0 flex-1 items-center gap-3.5 py-3 pr-3 pl-5 -outline-offset-3 transition-colors hover:bg-panel-subtle"
            >
              <Icon name={icon} className="size-5 text-accent-text" strokeWidth={2} />
              <span className="sr-only">{label}: </span>
              <span className="min-w-0 font-semibold text-text wrap-anywhere">{text}</span>
            </WebsiteLink>
          ) : (
            <a
              href={href ?? undefined}
              {...(/^https/.test(href ?? "") && { target: "_blank", rel: "noreferrer" })}
              className="flex min-h-15 min-w-0 flex-1 items-center gap-3.5 py-3 pr-3 pl-5 -outline-offset-3 transition-colors hover:bg-panel-subtle"
            >
              <Icon name={icon} className="size-5 text-accent-text" strokeWidth={2} />
              <span className="sr-only">{label}: </span>
              <span className="min-w-0 font-semibold text-text wrap-anywhere">{text}</span>
            </a>
          )}
          {icon === "phone" && links.whatsapp && (
            <a
              href={`https://wa.me/${new URL(links.whatsapp).pathname.slice(1)}`}
              target="_blank"
              rel="noreferrer"
              className="btn mr-3 min-h-11 px-3.5 text-[0.875rem]"
            >
              <Icon name="message" className="size-4.5 max-sm:hidden" strokeWidth={2} />
              WhatsApp
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}

function Loading() {
  return (
    <div role="status" className="mx-auto max-w-[34rem] space-y-5">
      <span className="sr-only">Loading the card</span>
      <div className="h-[max(13.5rem,52vw)] animate-pulse rounded-[26px] bg-pill sm:h-70" />
      <div className="h-14 animate-pulse rounded-full bg-pill" />
    </div>
  );
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="fade mx-auto max-w-[28rem] space-y-4 pt-[18vh] text-[1.0625rem] leading-relaxed">
      <h1>{title}</h1>
      {children}
    </div>
  );
}

import { readSocialLinks, type SocialLink, type SocialPlatform } from "../core/social";
import { SocialIcon } from "./SocialIcon";

const BRAND_TEXT: Record<SocialPlatform, string> = {
  whatsapp: "text-(--brand-whatsapp)",
  telegram: "text-(--brand-telegram)",
  reddit: "text-(--brand-reddit)",
};

const CONFIGURED_SOCIAL_LINKS = readSocialLinks(import.meta.env);

/** Config-driven official social links. Renders nothing when no URLs are configured. */
export function SocialLinks({
  links = CONFIGURED_SOCIAL_LINKS,
  variant = "footer",
}: {
  links?: ReadonlyArray<SocialLink>;
  variant?: "footer" | "settings";
}) {
  if (links.length === 0) return null;

  if (variant === "settings") {
    return (
      <section className="space-y-3">
        <h2>Community</h2>
        <div className="panel space-y-3">
          <p className="text-[0.9375rem] leading-relaxed text-body">
            Follow LeadLens updates and share feedback on official channels.
          </p>
          <ul className="flex flex-wrap gap-2">
            {links.map((link) => (
              <li key={link.id}>
                <a
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn min-h-11 px-4 text-[0.875rem]"
                >
                  <SocialIcon platform={link.id} className={`size-4.5 ${BRAND_TEXT[link.id]}`} />
                  <span>{link.label}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </section>
    );
  }

  return (
    <ul aria-label="Social links" className="flex flex-wrap items-center gap-2">
      {links.map((link) => (
        <li key={link.id}>
          <a
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-hairline bg-panel px-3 text-[0.8125rem] font-semibold text-text transition-[background-color,border-color,transform] duration-150 hover:border-border hover:bg-pill active:scale-[0.97]"
          >
            <SocialIcon platform={link.id} className={`size-3.5 ${BRAND_TEXT[link.id]}`} />
            <span>{link.label}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

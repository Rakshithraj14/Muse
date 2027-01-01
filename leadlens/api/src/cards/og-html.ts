import type { PublicCard } from "@leadlens/shared";

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]!);
}

/** Builds a concise, human-readable description from the visible card fields only. */
export function cardDescription(card: PublicCard): string {
  const parts: string[] = [];
  if (card.title && card.company) parts.push(`${card.title} at ${card.company}`);
  else if (card.title) parts.push(card.title);
  else if (card.company) parts.push(card.company);
  if (card.location) parts.push(card.location);
  if (card.bio) parts.push(card.bio);
  const summary = parts.join(" · ").trim();
  if (!summary) return `Digital visiting card for ${card.name} on LeadLens.`;
  return summary.length > 200 ? `${summary.slice(0, 197).trimEnd()}...` : summary;
}

export function renderCardOgHtml(card: PublicCard, canonicalUrl: string): string {
  const title = card.company ? `${card.name} - ${card.company}` : card.name;
  const description = cardDescription(card);
  const robots = card.isListed ? "" : '\n  <meta name="robots" content="noindex" />';
  const safeTitle = escapeHtml(title);
  const safeDescription = escapeHtml(description);
  const safeName = escapeHtml(card.name);
  const safeUrl = escapeHtml(canonicalUrl);
  const safeSubtitle = escapeHtml(
    [card.title, card.company].filter(Boolean).join(" at "),
  );
  const safeBio = card.bio ? `<p>${escapeHtml(card.bio)}</p>` : "";
  const accent = card.brandColor && /^#[0-9a-f]{6}$/i.test(card.brandColor) ? card.brandColor : "#c8f135";
  const ogImage =
    card.photoUrl && /^https:\/\/[^/?#]+/i.test(card.photoUrl) && !card.photoUrl.includes("@")
      ? `\n  <meta property="og:image" content="${escapeHtml(card.photoUrl)}" />\n  <meta name="twitter:image" content="${escapeHtml(card.photoUrl)}" />`
      : "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle}</title>
  <meta name="description" content="${safeDescription}" />${robots}
  <meta property="og:type" content="profile" />
  <meta property="og:title" content="${safeTitle}" />
  <meta property="og:description" content="${safeDescription}" />
  <meta property="og:url" content="${safeUrl}" />
  <meta property="og:site_name" content="LeadLens" />${ogImage}
  <meta name="twitter:card" content="${ogImage ? "summary_large_image" : "summary"}" />
  <meta name="twitter:title" content="${safeTitle}" />
  <meta name="twitter:description" content="${safeDescription}" />
  <link rel="canonical" href="${safeUrl}" />
</head>
<body style="background:#090a07;color:#f5f7f0;font-family:system-ui,sans-serif;padding:2rem;line-height:1.5">
  <main style="max-width:34rem;margin:0 auto">
    <h1>${safeName}</h1>
    ${safeSubtitle ? `<p>${safeSubtitle}</p>` : ""}
    ${safeBio}
    <p><a href="${safeUrl}" style="color:${accent}">Open visiting card</a></p>
  </main>
</body>
</html>`;
}

export function renderMissingCardHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Visiting card not found</title>
  <meta name="robots" content="noindex" />
</head>
<body style="background:#090a07;color:#f5f7f0;font-family:system-ui,sans-serif;padding:2rem;line-height:1.5">
  <main style="max-width:34rem;margin:0 auto">
    <h1>There is no card here</h1>
    <p>The link may be mistyped, or the owner has taken the card down.</p>
  </main>
</body>
</html>`;
}

/** The card in an address such as "/c/asha-rao", or null for any other page. */
export function cardSlug(pathname: string): string | null {
  const segment = /^\/c\/([^/]+)\/?$/.exec(pathname)?.[1];
  return segment ? segment.toLowerCase() : null;
}

/** What the QR code and a printed card say. */
export function cardUrl(origin: string, slug: string): string {
  return `${origin}/c/${slug}`;
}

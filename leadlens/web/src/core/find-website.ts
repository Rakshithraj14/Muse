import { printedWebsiteUrl, websiteUrl } from "./lead-actions";

/** How long the hosts get to answer. Someone is looking at an empty tab meanwhile. */
export const PROBE_MS = 3500;

/** The printed address and its twin with or without "www.", printed one first. */
export function websiteCandidates(website: string): string[] {
  const printed = printedWebsiteUrl(website);
  if (!printed) return [];
  const url = new URL(printed);
  // The app is served over https, where browsers block requests to http. Most sites have both.
  if (url.protocol === "http:") {
    if (url.port) return [];
    url.protocol = "https:";
  }
  const isAddress = /^[\d.]+$|^\[/.test(url.hostname);
  const twin = new URL(url);
  twin.hostname = /^www\./.test(url.hostname) ? url.hostname.slice(4) : `www.${url.hostname}`;
  return isAddress || !twin.hostname.includes(".") ? [url.href] : [url.href, twin.href];
}

/**
 * The address where a lead's website answers, or null when none does.
 * Both hosts are asked at once. The printed one wins if it answers in time.
 */
export async function findWebsite(website: string): Promise<string | null> {
  const candidates = websiteCandidates(website);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_MS);
  const answers = candidates.map((url) => answersAt(url, controller.signal));
  try {
    for (const [index, url] of candidates.entries()) {
      if (await answers[index]) return url;
    }
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  // Silence says nothing about a site printed as http, because that address could not be asked.
  const link = websiteUrl(website);
  return link?.startsWith("http:") ? link : null;
}

/**
 * True for any response, even an error page. Its content stays hidden from the app.
 * A few working sites refuse requests from other sites, which looks the same as no answer,
 * so false must never be the end of the road for the user.
 */
async function answersAt(url: string, signal: AbortSignal): Promise<boolean> {
  try {
    await fetch(url, {
      mode: "no-cors",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      signal,
    });
    return true;
  } catch {
    return false;
  }
}

/** A Google search for the company's own site, or for the printed host when no company is known. */
export function websiteSearchUrl(company: string, website: string): string {
  const query = company.trim() ? `${company.trim()} official website` : website.trim();
  return `https://www.google.com/search?${new URLSearchParams({ q: query })}`;
}

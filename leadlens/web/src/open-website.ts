import { findWebsite } from "./core/find-website";
import { websiteUrl } from "./core/lead-actions";

/**
 * Opens a lead's website in a new tab, at whichever host answers. Call it straight from the click:
 * popup blockers only allow a tab that opens before any waiting.
 * Resolves to false when no host answered, and the tab is closed again.
 * Returns null when the plain link should do the job: offline, or no tab was allowed.
 */
export function openWebsite(website: string): Promise<boolean> | null {
  const href = websiteUrl(website);
  if (!href || !navigator.onLine) return null;
  const tab = window.open("", "_blank");
  if (!tab) return null;
  // The website must not be able to steer the app's own tab.
  tab.opener = null;
  const link = showWaiting(tab.document, href);

  return findWebsite(website).then((url) => {
    if (!isWaiting(tab, link)) return true;
    if (!url) {
      tab.close();
      return false;
    }
    // Following a link, unlike setting the location, can leave out the referrer.
    link.href = url;
    link.click();
    return true;
  });
}

/** Fills the empty tab. The link also helps when a phone pauses the app behind the new tab. */
function showWaiting(page: Document, href: string): HTMLAnchorElement {
  const { backgroundColor, color } = getComputedStyle(document.body);
  const { host } = new URL(href);
  page.title = host;
  page.body.style.cssText = `margin:0;min-height:100vh;display:grid;place-content:center;justify-items:center;text-align:center;overflow-wrap:anywhere;font:600 18px/1.5 system-ui,sans-serif;background:${backgroundColor};color:${color}`;
  const text = page.createElement("p");
  text.textContent = `Finding ${host}`;
  text.style.margin = "0 24px";
  const link = page.createElement("a");
  link.href = href;
  link.rel = "noreferrer";
  link.textContent = "Open it now";
  link.style.cssText = "padding:12px 24px;color:inherit;font-size:16px";
  page.body.append(text, link);
  return link;
}

/** False once the user closed the tab or went on to a website in it. */
function isWaiting(tab: Window, link: HTMLAnchorElement): boolean {
  try {
    return !tab.closed && tab.document.contains(link);
  } catch {
    return false;
  }
}

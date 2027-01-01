import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebsiteChoices, WebsiteLink } from "./components/WebsiteLink";
import { openWebsite } from "./open-website";

const fetchMock = vi.fn<(url: string) => Promise<Response>>();
const open = vi.fn();

function fakeTab() {
  const link = { href: "", rel: "", textContent: "", style: {}, click: vi.fn() };
  const page = {
    title: "",
    body: { style: {}, append: vi.fn() },
    createElement: (tag: string) => (tag === "a" ? link : { style: {} }),
    contains: vi.fn(() => true),
  };
  return { link, page, tab: { closed: false, opener: {} as unknown, document: page, close: vi.fn() } };
}

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(new Response());
  open.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("window", { open });
  vi.stubGlobal("document", { body: {} });
  vi.stubGlobal("getComputedStyle", () => ({ backgroundColor: "black", color: "white" }));
});
afterEach(() => void vi.unstubAllGlobals());

describe("openWebsite", () => {
  it("opens the tab before asking any host, then follows the one that answers", async () => {
    const { tab, link } = fakeTab();
    open.mockReturnValue(tab);
    fetchMock.mockImplementation(async (url) => {
      if (url.includes("www.")) throw new TypeError("Failed to fetch");
      return new Response();
    });
    const opening = openWebsite("www.zenith.in");
    expect(open).toHaveBeenCalledOnce();
    expect(open.mock.invocationCallOrder[0]).toBeLessThan(fetchMock.mock.invocationCallOrder[0]!);
    expect(tab.opener).toBeNull();
    expect(link.click).not.toHaveBeenCalled();

    expect(await opening).toBe(true);
    expect(link).toMatchObject({ href: "https://zenith.in/", rel: "noreferrer" });
    expect(link.click).toHaveBeenCalledOnce();
    expect(tab.close).not.toHaveBeenCalled();
  });

  it("closes the tab and reports when neither answers", async () => {
    const { tab, link } = fakeTab();
    open.mockReturnValue(tab);
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await openWebsite("www.zenith.in")).toBe(false);
    expect(tab.close).toHaveBeenCalledOnce();
    expect(link.click).not.toHaveBeenCalled();
  });

  it.each(["closed the tab", "went on to a website"])("leaves the tab alone when the user %s", async (what) => {
    const { tab, page, link } = fakeTab();
    open.mockReturnValue(tab);
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    const opening = openWebsite("www.zenith.in");
    if (what === "closed the tab") tab.closed = true;
    else
      page.contains.mockImplementation(() => {
        throw new DOMException("Blocked a frame", "SecurityError");
      });
    expect(await opening).toBe(true);
    expect(tab.close).not.toHaveBeenCalled();
    expect(link.click).not.toHaveBeenCalled();
  });

  it("leaves it to the plain link when the tab is blocked, offline, or the text is no address", () => {
    open.mockReturnValue(null);
    expect(openWebsite("www.zenith.in")).toBeNull();
    open.mockClear();
    expect(openWebsite("n/a")).toBeNull();
    vi.stubGlobal("navigator", { onLine: false });
    expect(openWebsite("www.zenith.in")).toBeNull();
    expect(open).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("website markup", () => {
  it("is a plain link underneath, and nothing for text that is no address", () => {
    const render = (website: string) =>
      renderToStaticMarkup(createElement(WebsiteLink, { website, company: "Zenith", children: "Go" }));
    expect(render("www.shop.zenith.in")).toBe(
      '<a href="https://shop.zenith.in/" target="_blank" rel="noopener noreferrer">Go</a>',
    );
    expect(render("n/a")).toBe("");
  });

  it("offers a search and the printed link", () => {
    const searchUrl = "https://www.google.com/search?q=Zenith+official+website";
    const html = renderToStaticMarkup(
      createElement(WebsiteChoices, { href: "https://zenith.in/", searchUrl, onChoose: vi.fn() }),
    );
    expect(html).toContain(`href="${searchUrl}"`);
    expect(html).toContain("Search Google instead");
    expect(html).toContain('href="https://zenith.in/"');
  });
});

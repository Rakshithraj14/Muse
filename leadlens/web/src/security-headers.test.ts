import { describe, expect, it } from "vitest";
import tesseractCore from "tesseract.js-core/package.json";
import tesseract from "tesseract.js/package.json";
import indexHtml from "../index.html?raw";
import headers from "../public/_headers?raw";

const policy = new Map(
  /Content-Security-Policy: (.*)/.exec(headers)![1]!.split(";").map((part) => {
    const [name, ...sources] = part.trim().split(" ");
    return [name!, sources];
  }),
);

describe("the headers of the web app", () => {
  it("allow the inline script of the page, which changes its hash with every edit", async () => {
    const scripts = [...indexHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    expect(scripts).toHaveLength(1);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(scripts[0]![1]!));
    const hash = btoa(String.fromCharCode(...new Uint8Array(digest)));
    expect(policy.get("script-src")).toContain(`'sha256-${hash}'`);
  });

  it("allow the text recognition at the installed versions only", () => {
    const fromCdn = policy.get("script-src")!.filter((source) => source.includes("jsdelivr"));
    expect(fromCdn).toEqual([
      `https://cdn.jsdelivr.net/npm/tesseract.js@v${tesseract.version}/`,
      `https://cdn.jsdelivr.net/npm/tesseract.js-core@v${tesseractCore.version}/`,
    ]);
  });

  it("refuse other scripts, and other sites that frame the app", () => {
    for (const source of ["'unsafe-inline'", "'unsafe-eval'", "https:", "*", "data:"]) {
      expect(policy.get("script-src")).not.toContain(source);
    }
    expect(policy.get("frame-ancestors")).toEqual(["'none'"]);
    expect(policy.get("object-src")).toEqual(["'none'"]);
    expect(policy.get("base-uri")).toEqual(["'none'"]);
    expect(headers).toContain("X-Content-Type-Options: nosniff");
  });
});

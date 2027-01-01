import { isHttpsWebsiteUrl } from "@leadlens/shared/schemas";
import { HttpError } from "../http";
import { getCachedWebsite, putCachedWebsite } from "./cache";

export const DOH_ENDPOINT = "https://cloudflare-dns.com/dns-query";
export const MAX_WEBSITE_REDIRECTS = 3;
export const WEBSITE_TIMEOUT_MS = 10_000;
export const MAX_WEBSITE_BYTES = 500_000;
export const MAX_WEBSITE_TEXT_CHARS = 6_000;

const WEBSITE_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const HTML_MEDIA_TYPES = new Set(["text/html", "application/xhtml+xml"]);

const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa"];

interface DohAnswer {
  type?: number;
  data?: string;
}

interface DohResponse {
  Status?: number;
  Answer?: DohAnswer[];
}

export type WebsiteFetchResult =
  | { ok: true; url: string; text: string }
  | { ok: false; host: string; reason: string };

/**
 * Validates URL syntax, scheme, credentials, port, hostname blocklist, and literal IPs
 * without performing any network request. Throws 400 `blocked_website` when disallowed.
 */
export function parseAndCheckWebsiteUrl(raw: string): URL {
  if (!isHttpsWebsiteUrl(raw)) {
    throw new HttpError(
      400,
      "blocked_website",
      "Only public https:// website URLs are allowed.",
    );
  }
  const url = new URL(raw);
  url.hash = "";
  const host = normalizeHostname(url.hostname);
  if (!host) {
    throw new HttpError(400, "blocked_website", "Only public https:// website URLs are allowed.");
  }

  if (isBlockedHostname(host)) {
    throw new HttpError(
      400,
      "blocked_website",
      "This website host is blocked for security reasons.",
    );
  }

  const ipv4 = parseIpv4(host);
  if (ipv4 !== null) {
    if (!isPublicIpv4(ipv4)) {
      throw new HttpError(
        400,
        "blocked_website",
        "Private, loopback, link-local, and metadata addresses are blocked.",
      );
    }
    return url;
  }

  const ipv6 = parseIpv6(host);
  if (ipv6 !== null) {
    if (!isPublicIpv6(ipv6)) {
      throw new HttpError(
        400,
        "blocked_website",
        "Private, loopback, link-local, and metadata addresses are blocked.",
      );
    }
    return url;
  }

  // Block single-label hostnames (e.g. "metadata", "intranet", "redis").
  if (!host.includes(".")) {
    throw new HttpError(
      400,
      "blocked_website",
      "This website host is blocked for security reasons.",
    );
  }

  return url;
}

/**
 * Fetches a company's homepage server-side with strict SSRF controls:
 * - https:// only, no credentials, default port 443 only
 * - blocks private, loopback, link-local, metadata, reserved, and multicast IPs (via literal check + DoH)
 * - validates every redirect hop the same way (max 3 redirects)
 * - 10s total timeout, 500KB byte cap, HTML content-type only
 * - strips scripts/styles/tags to plain text capped at 6000 chars
 *
 * Throws `HttpError(400, "blocked_website", ...)` for SSRF-blocked targets (including redirects).
 * Returns `{ ok: false, host, reason }` for unreachable or unusable sites so callers can fall back.
 */
export async function fetchCompanyWebsite(
  rawUrl: string,
  cache?: KVNamespace,
): Promise<WebsiteFetchResult> {
  const deadline = Date.now() + WEBSITE_TIMEOUT_MS;
  let currentUrl = parseAndCheckWebsiteUrl(rawUrl);
  const cacheKeyUrl = currentUrl.toString();

  const cached = await getCachedWebsite(cache, cacheKeyUrl, MAX_WEBSITE_TEXT_CHARS);
  if (cached) {
    return { ok: true, url: cached.url, text: cached.text };
  }

  for (let redirects = 0; ; redirects++) {
    const host = normalizeHostname(currentUrl.hostname);

    const dnsCheck = await verifyPublicDns(host, deadline);
    if (!dnsCheck.ok) {
      return { ok: false, host, reason: dnsCheck.reason };
    }

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      return { ok: false, host, reason: "request timed out" };
    }

    let response: Response;
    try {
      response = await fetch(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        headers: {
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
          "User-Agent": WEBSITE_USER_AGENT,
        },
        signal: AbortSignal.timeout(remainingMs),
      });
    } catch (error) {
      return { ok: false, host, reason: isTimeoutError(error) ? "request timed out" : "site could not be reached" };
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      await cancelBody(response);
      if (redirects >= MAX_WEBSITE_REDIRECTS) {
        return { ok: false, host, reason: "too many redirects" };
      }
      const location = response.headers.get("Location");
      if (!location) {
        return { ok: false, host, reason: "invalid redirect response" };
      }
      let nextRaw: string;
      try {
        nextRaw = new URL(location, currentUrl).toString();
      } catch {
        throw new HttpError(400, "blocked_website", "Website redirected to an invalid URL.");
      }
      currentUrl = parseAndCheckWebsiteUrl(nextRaw);
      continue;
    }

    if (!response.ok) {
      await cancelBody(response);
      return { ok: false, host, reason: `HTTP ${response.status}` };
    }

    if (!isHtmlContentType(response.headers.get("Content-Type"))) {
      await cancelBody(response);
      return { ok: false, host, reason: "response was not HTML" };
    }

    const declaredLength = Number(response.headers.get("Content-Length"));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_WEBSITE_BYTES) {
      await cancelBody(response);
      return { ok: false, host, reason: "page exceeded 500KB limit" };
    }

    const bodyResult = await readBodyWithCap(response, MAX_WEBSITE_BYTES, deadline);
    if (!bodyResult.ok) {
      return { ok: false, host, reason: bodyResult.reason };
    }

    const html = new TextDecoder("utf-8", { fatal: false }).decode(bodyResult.bytes);
    const text = stripHtmlToText(html, MAX_WEBSITE_TEXT_CHARS);
    if (!text) {
      return { ok: false, host, reason: "page had no readable text content" };
    }

    const finalUrl = currentUrl.toString();
    await putCachedWebsite(cache, cacheKeyUrl, { url: finalUrl, text });
    return { ok: true, url: finalUrl, text };
  }
}

async function verifyPublicDns(
  host: string,
  deadline: number,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  // Literal public IPs have already been verified by parseAndCheckWebsiteUrl.
  if (parseIpv4(host) !== null || parseIpv6(host) !== null) {
    return { ok: true };
  }

  const remainingMs = deadline - Date.now();
  if (remainingMs <= 0) {
    return { ok: false, reason: "DNS lookup timed out" };
  }

  const [aResult, aaaaResult] = await Promise.all([
    queryDoh(host, "A", remainingMs),
    queryDoh(host, "AAAA", remainingMs),
  ]);

  // Always check any returned records before failing for unreachable DNS.
  const answers = [...(aResult.answers ?? []), ...(aaaaResult.answers ?? [])];
  let publicCount = 0;

  for (const answer of answers) {
    if (answer.type === 1) {
      const parsed = typeof answer.data === "string" ? parseIpv4(answer.data.trim()) : null;
      if (parsed === null || !isPublicIpv4(parsed)) {
        throw new HttpError(
          400,
          "blocked_website",
          "Website resolved to a blocked non-public IP address.",
        );
      }
      publicCount++;
    } else if (answer.type === 28) {
      const parsed = typeof answer.data === "string" ? parseIpv6(answer.data.trim()) : null;
      if (parsed === null || !isPublicIpv6(parsed)) {
        throw new HttpError(
          400,
          "blocked_website",
          "Website resolved to a blocked non-public IP address.",
        );
      }
      publicCount++;
    }
  }

  // Fail closed if either DoH lookup failed.
  if (!aResult.ok || !aaaaResult.ok) {
    const timedOut = aResult.reason === "timeout" || aaaaResult.reason === "timeout";
    return { ok: false, reason: timedOut ? "DNS lookup timed out" : "could not resolve website DNS" };
  }

  if (publicCount === 0) {
    return { ok: false, reason: "domain did not resolve to a public address" };
  }

  return { ok: true };
}

async function queryDoh(
  host: string,
  recordType: "A" | "AAAA",
  timeoutMs: number,
): Promise<{ ok: boolean; answers?: DohAnswer[]; reason?: "timeout" | "error" }> {
  const queryUrl = `${DOH_ENDPOINT}?name=${encodeURIComponent(host)}&type=${recordType}`;
  try {
    const response = await fetch(queryUrl, {
      method: "GET",
      headers: { Accept: "application/dns-json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      await cancelBody(response);
      return { ok: false, reason: "error" };
    }
    const payload = await response.json<DohResponse | null>();
    if (!payload || typeof payload !== "object") {
      return { ok: false, reason: "error" };
    }
    const answers = Array.isArray(payload.Answer) ? payload.Answer : [];
    // NXDOMAIN/SERVFAIL/other non-zero status is ok=false unless records were returned to inspect.
    if (typeof payload.Status === "number" && payload.Status !== 0) {
      return { ok: false, answers, reason: "error" };
    }
    return { ok: true, answers };
  } catch (error) {
    return { ok: false, reason: isTimeoutError(error) ? "timeout" : "error" };
  }
}

async function readBodyWithCap(
  response: Response,
  maxBytes: number,
  deadline: number,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; reason: string }> {
  if (!response.body) {
    return { ok: true, bytes: new Uint8Array(0) };
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      if (Date.now() > deadline) {
        await reader.cancel().catch(() => {});
        return { ok: false, reason: "request timed out" };
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, reason: "page exceeded 500KB limit" };
      }
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    return { ok: false, reason: isTimeoutError(error) ? "request timed out" : "failed while reading page" };
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: out };
}

function isHtmlContentType(header: string | null): boolean {
  if (!header) return false;
  const mediaType = header.split(";")[0]!.trim().toLowerCase();
  return HTML_MEDIA_TYPES.has(mediaType);
}

function normalizeHostname(hostname: string): string {
  const lower = hostname.trim().toLowerCase();
  const unbracketed = lower.startsWith("[") && lower.endsWith("]") ? lower.slice(1, -1) : lower;
  return unbracketed.replace(/\.+$/, "");
}

function isBlockedHostname(host: string): boolean {
  if (host === "localhost" || host === "metadata") return true;
  return BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/** Parses a canonical dotted-quad IPv4 address into an unsigned 32-bit integer, or null. */
export function parseIpv4(input: string): number | null {
  const parts = input.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    if (part.length > 1 && part.startsWith("0")) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    value = (value << 8) | octet;
  }
  return value >>> 0;
}

/** Returns true only for globally routable unicast IPv4 addresses. */
export function isPublicIpv4(addr: number): boolean {
  const inCidr = (base: number, prefix: number) => {
    const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
    return ((addr & mask) >>> 0) === (base >>> 0);
  };
  const ip = (a: number, b: number, c: number, d: number) =>
    (((a << 24) | (b << 16) | (c << 8) | d) >>> 0);

  if (inCidr(ip(0, 0, 0, 0), 8)) return false; // Unspecified / "this" network
  if (inCidr(ip(10, 0, 0, 0), 8)) return false; // RFC 1918 private
  if (inCidr(ip(100, 64, 0, 0), 10)) return false; // CGNAT RFC 6598
  if (inCidr(ip(127, 0, 0, 0), 8)) return false; // Loopback
  if (inCidr(ip(169, 254, 0, 0), 16)) return false; // Link-local & cloud metadata (169.254.169.254)
  if (inCidr(ip(172, 16, 0, 0), 12)) return false; // RFC 1918 private
  if (inCidr(ip(192, 0, 0, 0), 24)) return false; // IETF protocol assignments
  if (inCidr(ip(192, 0, 2, 0), 24)) return false; // TEST-NET-1
  if (inCidr(ip(192, 88, 99, 0), 24)) return false; // 6to4 relay anycast (deprecated)
  if (inCidr(ip(192, 168, 0, 0), 16)) return false; // RFC 1918 private
  if (inCidr(ip(198, 18, 0, 0), 15)) return false; // Benchmarking
  if (inCidr(ip(198, 51, 100, 0), 24)) return false; // TEST-NET-2
  if (inCidr(ip(203, 0, 113, 0), 24)) return false; // TEST-NET-3
  if (inCidr(ip(224, 0, 0, 0), 4)) return false; // Multicast
  if (inCidr(ip(240, 0, 0, 0), 4)) return false; // Reserved / limited broadcast
  return true;
}

/** Parses an IPv6 address (with optional :: compression or trailing IPv4) into a 128-bit bigint, or null. */
export function parseIpv6(input: string): bigint | null {
  if (!input.includes(":")) return null;
  // Strip brackets and fail on unexpected zone identifiers (e.g. %eth0).
  const raw = input.startsWith("[") && input.endsWith("]") ? input.slice(1, -1) : input;
  if (raw.includes("%")) return null;

  let text = raw;
  const lastColon = text.lastIndexOf(":");
  if (text.includes(".")) {
    const tail = text.slice(lastColon + 1);
    const v4 = parseIpv4(tail);
    if (v4 === null) return null;
    const high = ((v4 >>> 16) & 0xffff).toString(16);
    const low = (v4 & 0xffff).toString(16);
    text = `${text.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const halves = text.split("::");
  if (halves.length > 2) return null;

  const parseGroups = (part: string): number[] | null => {
    if (part === "") return [];
    const tokens = part.split(":");
    const groups: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(token)) return null;
      groups.push(parseInt(token, 16));
    }
    return groups;
  };

  const left = parseGroups(halves[0]!);
  if (!left) return null;

  let fullGroups: number[];
  if (halves.length === 2) {
    const right = parseGroups(halves[1]!);
    if (!right) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    fullGroups = [...left, ...Array<number>(missing).fill(0), ...right];
  } else {
    if (left.length !== 8) return null;
    fullGroups = left;
  }

  let value = 0n;
  for (const group of fullGroups) {
    value = (value << 16n) | BigInt(group);
  }
  return value;
}

/** Returns true only for globally routable unicast IPv6 addresses. */
export function isPublicIpv6(addr: bigint): boolean {
  const inCidr = (base: bigint, prefix: number) => {
    const shift = BigInt(128 - prefix);
    return (addr >> shift) === (base >> shift);
  };

  // Only global unicast space (2000::/3) is allowed; blocks ::, ::1, ::ffff:0:0/96, fc00::/7, fe80::/10, ff00::/8, etc.
  if (!inCidr(0x2000_0000_0000_0000_0000_0000_0000_0000n, 3)) return false;
  // Block special-purpose ranges within 2000::/3.
  if (inCidr(0x2001_0000_0000_0000_0000_0000_0000_0000n, 32)) return false; // Teredo
  if (inCidr(0x2001_0db8_0000_0000_0000_0000_0000_0000n, 32)) return false; // Documentation
  if (inCidr(0x2002_0000_0000_0000_0000_0000_0000_0000n, 16)) return false; // 6to4 (embeds IPv4)
  return true;
}

/** Elements whose content is not text of the page. */
const SKIPPED_ELEMENTS = new Set(["script", "style", "noscript", "svg", "template", "iframe"]);
const ENDS_A_LINE = new Set(
  "p div li h1 h2 h3 h4 h5 h6 tr section article header footer main nav blockquote td th".split(" "),
);
/** Longer tags are not worth searching for a description. */
const MAX_TAG_CHARS = 5_000;

/**
 * Extracts title, meta description, and visible body text from HTML, capped at `maxChars`.
 *
 * Goes through the page once. The page is a stranger's, and patterns such as /<[^>]*>/ search to
 * its end again for every "<", which takes minutes for a page made for that.
 */
export function stripHtmlToText(html: string, maxChars = MAX_WEBSITE_TEXT_CHARS): string {
  // Unlike toLowerCase, keeps every character in its place.
  const lower = html.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
  const found = new Map<string, number>();
  /** Like indexOf for a `from` that only goes up, but never searches the same part twice. */
  const find = (text: string, from: number): number => {
    const known = found.get(text);
    if (known !== undefined && (known < 0 || known >= from)) return known;
    const index = lower.indexOf(text, from);
    found.set(text, index);
    return index;
  };
  const tagName = /\/?[a-z][a-z0-9-]*/y;

  let title = "";
  let description = "";
  let body = "";
  let isInHead = false;
  let position = 0;
  while (position < html.length) {
    const open = find("<", position);
    if (!isInHead) body += html.slice(position, open < 0 ? undefined : open);
    if (open < 0) break;

    if (lower.startsWith("<!--", open)) {
      const end = find("-->", open + 4);
      if (end < 0) break;
      body += " ";
      position = end + 3;
      continue;
    }
    const close = find(">", open);
    if (close < 0) break;
    position = close + 1;
    tagName.lastIndex = open + 1;
    const name = tagName.exec(lower)?.[0] ?? "";

    if (SKIPPED_ELEMENTS.has(name)) {
      const end = find(`</${name}`, position);
      const endClose = end < 0 ? -1 : find(">", end);
      if (endClose < 0) break;
      position = endClose + 1;
    } else if (name === "title" && !title) {
      const end = find("</title", position);
      if (end >= 0) title = cleanFragment(html.slice(position, end));
    } else if (name === "meta" && !description) {
      description = metaDescription(html.slice(open, Math.min(position, open + MAX_TAG_CHARS)));
    } else if (name === "head") {
      isInHead = find("</head", position) >= 0;
    } else if (name === "/head") {
      isInHead = false;
    }
    body += name === "br" || (name.startsWith("/") && ENDS_A_LINE.has(name.slice(1))) ? "\n" : " ";
  }

  const parts: string[] = [];
  if (title) parts.push(title);
  if (description && description !== title) parts.push(description);
  const text = cleanFragment(body);
  if (text) parts.push(text);
  return parts.join("\n").trim().slice(0, maxChars).trim();
}

function metaDescription(tag: string): string {
  const key = (readAttribute(tag, "name") ?? readAttribute(tag, "property"))?.toLowerCase();
  if (key !== "description" && key !== "og:description") return "";
  return cleanFragment(readAttribute(tag, "content") ?? "");
}

function readAttribute(tag: string, name: string): string | null {
  const regex = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const match = tag.match(regex);
  if (!match) return null;
  return match[1] ?? match[2] ?? match[3] ?? null;
}

function cleanFragment(raw: string): string {
  return decodeEntities(raw)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = parseInt(entity.slice(2), 16);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith("#")) {
      const code = parseInt(entity.slice(1), 10);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

async function cancelBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => {});
}

import { useEffect, useRef, useState } from "react";
import { Brackets } from "../components/Brackets";
import { Icon } from "../components/Icon";
import { ShareBar } from "../components/ShareBar";
import { SocialLinks } from "../components/SocialLinks";
import { LANDING_FAQS, LANDING_FEATURES, SITE_URL } from "../core/landing-content";
import { LEADLENS_SHARE_MESSAGE, LEADLENS_SHARE_TITLE } from "../core/social";

const SAMPLE_FIELDS = [
  { id: "name", label: "Meera Nair", sub: "Buying manager" },
  { id: "company", label: "Northline Textiles" },
  { id: "phone", label: "+91 98450 12345" },
] as const;

/** Shown until the first lead is saved. */
export function LandingView() {
  return (
    <div className="space-y-16 sm:space-y-24">
      <div className="grid items-center gap-7 lg:min-h-[calc(100dvh-10rem)] lg:grid-cols-[1.06fr_1fr] lg:gap-14">
        <div className="space-y-4 sm:space-y-6">
          <p className="inline-flex items-center gap-2 rounded-full border border-hairline bg-panel px-3.5 py-1.5 text-[0.75rem] font-bold tracking-[0.06em] text-muted uppercase">
            <span aria-hidden="true" className="size-2 rounded-full bg-lime-frame" />
            Card &amp; badge OCR
          </p>

          <h1 className="text-[2.75rem] leading-[0.98] tracking-[-0.04em] sm:text-[3.75rem] lg:text-[4.5rem]">
            Scan a card.
            <br />
            Know who to{" "}
            <span className="relative inline-block">
              call.
              <span
                aria-hidden="true"
                className="absolute right-0 -bottom-1.5 left-0 h-1.5 rounded-full bg-accent sm:-bottom-2 sm:h-2"
              />
            </span>
          </h1>

          <p className="max-w-[30rem] text-[1.0625rem] leading-relaxed text-body">
            Snap a business card or event badge, or pick a photo. LeadLens reads every detail on
            your device and keeps it ready to call, save, or export.
          </p>

          <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center">
            <a
              href="#/scan"
              className="btn btn-primary min-h-14 w-full px-7 text-[1rem] sm:w-auto sm:px-8"
            >
              <Icon name="aperture" className="size-5" strokeWidth={2.2} />
              Start scanning
              <Icon name="arrowRight" className="size-4.5" strokeWidth={2.2} />
            </a>
            <a href="#/leads" className="btn min-h-14 w-full px-6 text-[0.9375rem] sm:w-auto">
              View leads
            </a>
          </div>

          <div className="grid grid-cols-3 gap-2.5 pt-2 sm:gap-3">
            <MetricTile value="0" label="Accounts needed" highlight />
            <MetricTile value="10" label="Free scans a month" />
            <MetricTile value="CSV" label="Ready export" />
          </div>
        </div>

        <ExampleScan />
      </div>

      <section aria-labelledby="features-heading" className="space-y-6">
        <div className="space-y-2">
          <p className="text-[0.75rem] font-bold tracking-[0.06em] text-muted uppercase">
            How it fits your workflow
          </p>
          <h2 id="features-heading" className="text-[1.75rem] leading-[1.1] tracking-[-0.025em] sm:text-[2.125rem]">
            Built for cards, badges, and trade shows
          </h2>
        </div>

        <ul className="grid gap-4 md:grid-cols-3">
          {LANDING_FEATURES.map(({ num, title, body }) => (
            <li key={num} className="panel space-y-3">
              <span className="numeral inline-block text-[0.875rem] text-accent-text">{num}</span>
              <h3 className="font-heading text-[1.125rem] leading-snug font-extrabold tracking-[-0.015em] text-text">
                {title}
              </h3>
              <p className="text-[0.9375rem] leading-relaxed text-body">{body}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="faq-heading" className="space-y-6">
        <div className="space-y-2">
          <p className="text-[0.75rem] font-bold tracking-[0.06em] text-muted uppercase">FAQ</p>
          <h2 id="faq-heading" className="text-[1.75rem] leading-[1.1] tracking-[-0.025em] sm:text-[2.125rem]">
            Frequently asked questions
          </h2>
        </div>

        <div className="divide-y divide-hairline overflow-hidden rounded-[26px] border border-hairline bg-panel">
          {LANDING_FAQS.map(({ question, answer }) => (
            <details key={question} className="group px-5 py-4 sm:px-6 sm:py-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-heading text-[1.0625rem] leading-snug font-extrabold text-text [&::-webkit-details-marker]:hidden">
                <span>{question}</span>
                <span
                  aria-hidden="true"
                  className="flex size-8 shrink-0 items-center justify-center rounded-full border border-hairline bg-panel-subtle text-accent-text transition-transform duration-200 group-open:rotate-45"
                >
                  +
                </span>
              </summary>
              <p className="mt-3 max-w-[46rem] text-[0.9375rem] leading-relaxed text-body">
                {answer}
              </p>
            </details>
          ))}
        </div>
      </section>

      <section aria-labelledby="share-heading" className="space-y-6">
        <div className="space-y-2">
          <p className="text-[0.75rem] font-bold tracking-[0.06em] text-muted uppercase">
            Spread the word
          </p>
          <h2 id="share-heading" className="text-[1.75rem] leading-[1.1] tracking-[-0.025em] sm:text-[2.125rem]">
            Share LeadLens
          </h2>
        </div>

        <div className="panel space-y-4">
          <p className="max-w-[42rem] rounded-[18px] border border-hairline bg-input px-4 py-3 text-[0.9375rem] leading-relaxed text-pretty text-body">
            {LEADLENS_SHARE_MESSAGE}
          </p>
          <ShareBar
            title={LEADLENS_SHARE_TITLE}
            message={LEADLENS_SHARE_MESSAGE}
            url={SITE_URL}
            includeReddit
            ariaLabel="Share LeadLens"
          />
        </div>
      </section>

      <footer className="flex flex-col items-start justify-between gap-3 border-t border-hairline pt-6 text-[0.875rem] text-muted sm:flex-row sm:items-center sm:gap-4">
        <div className="space-y-3">
          <p className="text-pretty">LeadLens: business card and event badge scanner. Free tier stored locally on your device.</p>
          <SocialLinks variant="footer" />
        </div>
        <div className="flex flex-wrap items-center gap-1 font-semibold sm:gap-2">
          <a href="#/scan" className="inline-flex min-h-11 items-center rounded-full px-2.5 transition-colors hover:text-text">
            Scan
          </a>
          <a href="#/leads" className="inline-flex min-h-11 items-center rounded-full px-2.5 transition-colors hover:text-text">
            Leads
          </a>
          <a href="#/settings" className="inline-flex min-h-11 items-center rounded-full px-2.5 transition-colors hover:text-text">
            Settings
          </a>
          <a href="#/privacy" className="inline-flex min-h-11 items-center rounded-full px-2.5 transition-colors hover:text-text">
            Privacy
          </a>
          <a href="#/terms" className="inline-flex min-h-11 items-center rounded-full px-2.5 transition-colors hover:text-text">
            Terms
          </a>
        </div>
      </footer>
    </div>
  );
}

function MetricTile({
  value,
  label,
  highlight = false,
}: {
  value: string;
  label: string;
  highlight?: boolean;
}) {
  return (
    <div
      className={`rounded-[22px] border px-3.5 py-3.5 sm:px-4 sm:py-4 ${
        highlight
          ? "border-nav-dock-border bg-stat-hero-bg text-stat-hero-ink"
          : "border-hairline bg-panel text-text"
      }`}
    >
      <p
        className={`numeral text-[1.75rem] sm:text-[2.125rem] ${
          highlight ? "text-lime-frame" : "text-text"
        }`}
      >
        {value}
      </p>
      <p
        className={`mt-1.5 text-[0.75rem] font-semibold leading-tight ${
          highlight ? "text-stat-hero-muted" : "text-muted"
        }`}
      >
        {label}
      </p>
    </div>
  );
}

/** Interactive sample scan: tapping replays the sweep and field-by-field capture. */
function ExampleScan() {
  const [scanId, setScanId] = useState(0);
  const [foundCount, setFoundCount] = useState(3);
  const [sweeping, setSweeping] = useState(false);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      for (const timer of timers.current) window.clearTimeout(timer);
    };
  }, []);

  function replayScan() {
    for (const timer of timers.current) window.clearTimeout(timer);
    timers.current = [];

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setFoundCount(3);
      setSweeping(false);
      return;
    }

    setScanId((current) => current + 1);
    setFoundCount(0);
    setSweeping(true);

    timers.current.push(
      window.setTimeout(() => setFoundCount(1), 220),
      window.setTimeout(() => setFoundCount(2), 420),
      window.setTimeout(() => setFoundCount(3), 620),
      window.setTimeout(() => setSweeping(false), 780),
    );
  }

  return (
    <div
      role="region"
      aria-label="Interactive example showing a business card being scanned into a lead"
      className="mx-auto w-full max-w-[30rem]"
    >
      <div
        className={`viewfinder flex aspect-[4/3.1] flex-col justify-between p-4 pb-11 sm:p-5 sm:pb-12 ${
          sweeping ? "card-lock-flash" : ""
        }`}
      >
        <div className="relative z-10 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[0.6875rem] font-bold tracking-[0.06em] text-[#e8ece0] uppercase backdrop-blur-sm">
            <span
              aria-hidden="true"
              className={`size-1.5 rounded-full ${sweeping ? "bg-lime-frame" : "bg-[#5ee69c]"}`}
            />
            {sweeping ? "Reading" : "Locked"}
          </span>
          <button
            type="button"
            onClick={replayScan}
            className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border border-white/15 bg-white/8 px-3.5 text-[0.75rem] font-bold text-[#f5f7f0] transition-[background-color,transform] duration-150 hover:bg-white/16 active:scale-95"
          >
            <Icon name="rotateCw" className="size-3.5" strokeWidth={2.2} />
            Replay scan
          </button>
        </div>

        <Brackets className="inset-4 top-12 bottom-12 sm:inset-5 sm:top-14 sm:bottom-13" />
        {sweeping ? (
          <div key={scanId} aria-hidden="true" className="scan-sweep-once" />
        ) : (
          <div aria-hidden="true" className="scan-sweep" />
        )}

        <button
          type="button"
          onClick={replayScan}
          aria-label="Replay sample card scan"
          className="relative mx-auto my-auto flex aspect-[1.62] w-[76%] -rotate-2 cursor-pointer flex-col justify-between overflow-hidden rounded-2xl bg-[#f4f6ef] p-[5.5%] text-left text-[#11130d] shadow-[0_22px_44px_rgb(0_0_0/0.55)] transition-transform duration-200 hover:rotate-0 active:scale-[0.98]"
        >
          <div aria-hidden="true" className="absolute inset-x-0 top-0 h-1.5 bg-[#11130d]" />
          <div aria-hidden="true" className="absolute top-0 right-0 h-1.5 w-[28%] bg-lime-frame" />

          <div className="pt-0.5">
            <p className="font-heading text-[1.15rem] leading-tight font-extrabold sm:text-[1.3rem]">
              <Found active={foundCount >= 1}>{SAMPLE_FIELDS[0].label}</Found>
            </p>
            <p className="mt-1 text-[0.75rem] font-medium text-[#525948]">{SAMPLE_FIELDS[0].sub}</p>
          </div>

          <div className="space-y-1.5 text-[0.75rem] font-bold">
            <p>
              <Found active={foundCount >= 2}>{SAMPLE_FIELDS[1].label}</Found>
            </p>
            <p className="tabular-nums">
              <Found active={foundCount >= 3}>{SAMPLE_FIELDS[2].label}</Found>
            </p>
          </div>
        </button>
      </div>

      {/* Extracted CRM lead card */}
      <div className="panel relative mx-2.5 -mt-9 space-y-3 p-4 sm:mx-4 sm:p-5">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="avatar-tile size-11 text-sm"
          >
            MN
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <p
                key={`name-${scanId}-${foundCount >= 1}`}
                className={`truncate font-heading text-[1.0625rem] font-extrabold text-text ${
                  foundCount >= 1 ? "lead-row-reveal" : "opacity-35"
                }`}
              >
                {foundCount >= 1 ? "Meera Nair" : "Reading name..."}
              </p>
              {foundCount === 3 && (
                <span className="chip shrink-0 border-success/35 bg-success/12 px-2 py-0.5 text-[0.6875rem] text-success">
                  Ready
                </span>
              )}
            </div>
            <p
              key={`co-${scanId}-${foundCount >= 2}`}
              className={`truncate text-[0.8125rem] font-medium text-muted ${
                foundCount >= 2 ? "lead-row-reveal" : "opacity-35"
              }`}
            >
              {foundCount >= 2 ? "Northline Textiles" : "Finding company..."}
            </p>
          </div>

          <div className="text-right">
            <p className="numeral text-[1.625rem] text-text">
              <span className={foundCount === 3 ? "text-accent-text" : "text-muted"}>
                {foundCount}
              </span>
              <span className="text-muted/60">/3</span>
            </p>
            <p className="text-[0.625rem] font-bold tracking-[0.06em] text-muted uppercase">
              Fields
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 rounded-[16px] border border-hairline bg-panel-subtle px-3.5 py-2.5">
          <span
            key={`ph-${scanId}-${foundCount >= 3}`}
            className={`flex items-center gap-2 text-[0.875rem] font-bold text-text tabular-nums ${
              foundCount >= 3 ? "lead-row-reveal" : "text-muted opacity-40"
            }`}
          >
            <Icon name="phone" className="size-4 text-accent-text" strokeWidth={2.2} />
            {foundCount >= 3 ? "+91 98450 12345" : "Reading number..."}
          </span>
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-on-accent">
            <Icon name="arrowRight" className="size-4" strokeWidth={2.5} />
          </span>
        </div>
      </div>
    </div>
  );
}

/** Text the reader has picked out on the sample card. */
function Found({ active, children }: { active: boolean; children: string }) {
  return (
    <span
      className={`rounded-md px-1.5 py-0.5 transition-all duration-200 ${
        active
          ? "found-highlight bg-lime-frame/35 outline-1 outline-[#4c6b00]"
          : "bg-transparent outline-0"
      }`}
    >
      {children}
    </span>
  );
}

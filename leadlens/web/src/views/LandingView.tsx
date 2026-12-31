import { Brackets } from "../components/Brackets";
import { Icon } from "../components/Icon";

/** Shown until the first lead is saved. */
export function LandingView() {
  return (
    <div className="grid items-center gap-9 lg:min-h-[calc(100dvh-12rem)] lg:grid-cols-[1.08fr_1fr] lg:gap-16">
      <div className="space-y-5">
        <p className="inline-flex items-center gap-2 rounded-full border border-hairline bg-panel px-3 py-1 text-xs font-bold tracking-wide text-muted">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-cyan" />
          Card &amp; badge scanner
        </p>
        <h1 className="text-[2.5rem] leading-[1.03] tracking-[-0.03em] sm:text-[3.5rem] lg:text-[4rem]">
          Scan a card. Know who to call first.
        </h1>
        <p className="max-w-[33rem] text-[1.0625rem] leading-relaxed text-body">
          Snap a business card or event badge, or pick a photo. LeadLens reads the details on your
          device and saves them ready to call, email, or export.
        </p>
        <div className="space-y-3 pt-1">
          <a href="#/scan" className="btn btn-primary min-h-[3.125rem] w-full sm:w-auto sm:px-8">
            <Icon name="aperture" />
            Start scanning
            <Icon name="arrowRight" className="size-4" />
          </a>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[0.8125rem] text-muted">
            <span className="inline-flex items-center gap-1.5">
              <Icon name="lock" className="size-3.5 text-accent-text" />
              No account needed
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Icon name="wifi" className="size-3.5 text-accent-text" />
              Offline ready
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Icon name="download" className="size-3.5 text-accent-text" />
              CSV export
            </span>
          </div>
        </div>
      </div>
      <ExampleScan />
    </div>
  );
}

/** A sample card in the viewfinder and the extracted lead it turns into. */
function ExampleScan() {
  return (
    <div
      role="img"
      aria-label="Example: a business card in the viewfinder, and the lead read from it"
      className="mx-auto w-full max-w-[30rem]"
    >
      <div className="viewfinder flex aspect-[4/3] items-center justify-center pb-8">
        <Brackets className="inset-4 bottom-12 sm:inset-5 sm:bottom-13" />
        <div aria-hidden="true" className="scan-sweep" />
        <div className="relative flex aspect-[1.6] w-[72%] -rotate-2 flex-col justify-between overflow-hidden rounded-lg bg-[#eef2f8] p-[5.5%] text-[#0c1424] shadow-[0_18px_36px_rgb(0_0_0/0.48)]">
          <div aria-hidden="true" className="absolute inset-x-0 top-0 h-1 bg-[#229cff]" />
          <div>
            <p className="font-heading text-lg leading-tight font-extrabold sm:text-xl">
              <Found>Meera Nair</Found>
            </p>
            <p className="mt-1 text-xs text-[#46566e]">Buying manager</p>
          </div>
          <div className="space-y-1.5 text-xs font-medium">
            <p>
              <Found>Northline Textiles</Found>
            </p>
            <p className="tabular-nums">
              <Found>+91 98450 12345</Found>
            </p>
          </div>
        </div>
      </div>
      <div className="panel relative mx-3 -mt-8 flex items-center gap-3.5 sm:mx-4">
        <span
          aria-hidden="true"
          className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-hairline bg-panel-subtle font-heading text-sm font-extrabold text-accent-text"
        >
          MN
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate font-bold text-text">Meera Nair</p>
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-success/35 bg-success/10 px-2 py-0.5 text-[0.6875rem] font-semibold text-success">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
              Ready
            </span>
          </div>
          <p className="truncate text-sm text-muted">Northline Textiles</p>
        </div>
        <span className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-accent text-on-accent shadow-(--btn-primary-shadow)">
          <Icon name="phone" className="size-4.5" />
        </span>
      </div>
    </div>
  );
}

/** Text the reader has picked out. */
function Found({ children }: { children: string }) {
  return (
    <span className="rounded-sm bg-cyan/25 px-1 py-0.5 outline-1 outline-[#0f98a8]">{children}</span>
  );
}

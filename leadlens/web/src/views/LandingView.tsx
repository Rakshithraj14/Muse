import { Brackets } from "../components/Brackets";
import { Icon } from "../components/Icon";

/** Shown until the first lead is saved. */
export function LandingView() {
  return (
    <div className="grid items-center gap-10 lg:min-h-[calc(100dvh-13rem)] lg:grid-cols-[1.1fr_1fr] lg:gap-16">
      <div>
        <h1 className="text-[2.75rem] leading-[1.02] tracking-[-0.03em] sm:text-6xl">
          Scan a card. Know who to call first.
        </h1>
        <p className="mt-4 max-w-[34rem] text-lg leading-relaxed">
          Photograph a business card or event badge. LeadLens reads the contact details on your
          device and saves them as a lead. No account needed.
        </p>
        <a href="#/scan" className="btn btn-primary mt-6 w-full sm:w-auto sm:px-8">
          <Icon name="aperture" />
          Scan your first card
        </a>
      </div>
      <ExampleScan />
    </div>
  );
}

/** A made-up card in the viewfinder and the lead it turns into. */
function ExampleScan() {
  return (
    <div
      role="img"
      aria-label="Example: a business card in the viewfinder, and the lead read from it"
      className="mx-auto w-full max-w-[30rem]"
    >
      <div className="viewfinder flex aspect-[4/3] items-center justify-center pb-7">
        <Brackets className="inset-x-4 top-4 bottom-11" />
        <div className="flex aspect-[1.6] w-[70%] -rotate-2 flex-col justify-between rounded-md bg-[#eef2f8] p-[5%] text-[#0c1424] shadow-[0_12px_28px_rgb(0_0_0/0.45)]">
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
            <p>
              <Found>+91 98450 12345</Found>
            </p>
          </div>
        </div>
      </div>
      <div className="panel relative mx-4 -mt-7 flex items-center gap-3 shadow-[0_16px_32px_rgb(0_0_0/0.3)]">
        <div className="min-w-0 flex-1">
          <p className="font-bold text-text">Meera Nair</p>
          <p className="text-sm text-muted">Northline Textiles</p>
        </div>
        <span className="flex size-11 items-center justify-center rounded-[10px] bg-accent text-on-accent">
          <Icon name="phone" />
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

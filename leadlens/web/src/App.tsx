import { useEffect, useSyncExternalStore } from "react";
import { Icon, type IconName } from "./components/Icon";
import { Logo } from "./components/Logo";
import { useLeads } from "./leads";
import { LandingView } from "./views/LandingView";
import { LeadsView } from "./views/LeadsView";
import { ScanView } from "./views/ScanView";
import { SettingsView } from "./views/SettingsView";

const NAV: ReadonlyArray<{ hash: string; label: string; icon: IconName }> = [
  { hash: "#/leads", label: "Leads", icon: "list" },
  { hash: "#/scan", label: "Scan", icon: "aperture" },
  { hash: "#/settings", label: "Settings", icon: "settings" },
];

const VIEWS = {
  "#/": LandingView,
  "#/leads": LeadsView,
  "#/scan": ScanView,
  "#/settings": SettingsView,
};

function subscribeToHash(listener: () => void): () => void {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

/** The start page introduces the app until the first lead is saved, then opens Scan. */
function currentPage(hash: string, hasLeads: boolean): keyof typeof VIEWS {
  if (hash === "#/leads" || hash === "#/scan" || hash === "#/settings") return hash;
  return hasLeads ? "#/scan" : "#/";
}

export function App() {
  const hash = useSyncExternalStore(subscribeToHash, () => window.location.hash);
  const page = currentPage(hash, useLeads().length > 0);
  const View = VIEWS[page];

  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would call as a cleanup.
    window.scrollTo(0, 0);
  }, [page]);

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 border-b border-hairline bg-bg/85 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[75rem] items-center justify-between gap-2 px-3 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:px-6">
          <a href="#/" aria-label="LeadLens home" className="justify-self-start rounded-lg py-1">
            <Logo />
          </a>
          <nav aria-label="Main">
            <ul className="flex items-center gap-0.5 sm:gap-1">
              {NAV.map(({ hash, label, icon }) => (
                <li key={hash}>
                  <a
                    href={hash}
                    aria-current={page === hash ? "page" : undefined}
                    className="flex h-11 min-w-13 flex-col items-center justify-center gap-0.5 rounded-[10px] border border-transparent px-2 text-[0.6875rem] font-medium text-muted transition-[background-color,color,border-color,box-shadow] duration-150 hover:text-text aria-[current=page]:border-border/70 aria-[current=page]:bg-thumb aria-[current=page]:font-bold aria-[current=page]:text-text aria-[current=page]:shadow-(--thumb-shadow) sm:h-10 sm:flex-row sm:gap-2 sm:px-4 sm:text-[0.9rem]"
                  >
                    <Icon name={icon} className="size-[1.125rem] sm:size-4.5" />
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <p
            title="Leads are stored locally on this device"
            className="flex items-center gap-1.5 justify-self-end rounded-full border border-hairline bg-panel/75 px-2.5 py-1.5 text-[0.75rem] font-medium text-muted max-[23rem]:hidden sm:px-3"
          >
            <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
            <Icon name="smartphone" className="size-3.5 text-muted" />
            <span className="max-sm:sr-only">On this device</span>
          </p>
        </div>
      </header>
      <main
        key={page}
        className={`fade mx-auto px-4 pt-7 pb-[max(4rem,env(safe-area-inset-bottom))] sm:px-6 sm:pt-11 ${
          page === "#/" ? "max-w-[75rem]" : "max-w-[45rem]"
        }`}
      >
        <View />
      </main>
    </div>
  );
}

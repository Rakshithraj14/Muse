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
      <header className="sticky top-0 z-20 bg-bg/90 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[75rem] items-center justify-between gap-3 px-4 sm:grid sm:h-18 sm:grid-cols-[1fr_auto_1fr] sm:px-6">
          <a
            href="#/"
            aria-label="LeadLens home"
            className="justify-self-start rounded-full py-1 pr-2 transition-opacity hover:opacity-85"
          >
            <Logo />
          </a>

          {/* Desktop pill navigation */}
          <nav aria-label="Main" className="hidden sm:block">
            <ul className="dock-nav flex items-center gap-1 rounded-full p-1.5">
              {NAV.map(({ hash, label, icon }) => (
                <li key={hash}>
                  <a
                    href={hash}
                    aria-current={page === hash ? "page" : undefined}
                    className="flex h-10 items-center gap-2 rounded-full px-5 text-[0.875rem] font-semibold text-nav-dock-ink transition-[background-color,color,transform] duration-150 hover:text-[#f5f7f0] active:scale-[0.97] aria-[current=page]:bg-accent aria-[current=page]:font-bold aria-[current=page]:text-on-accent"
                  >
                    <Icon name={icon} className="size-4" strokeWidth={2} />
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <p
            title="Leads are stored locally on this device"
            className="flex items-center gap-2 justify-self-end rounded-full border border-hairline bg-panel px-3 py-1.5 text-[0.75rem] font-bold text-text"
          >
            <span aria-hidden="true" className="size-2 rounded-full bg-success" />
            <span className="sm:hidden">Local</span>
            <span className="hidden sm:inline">On this device</span>
          </p>
        </div>
      </header>

      <main
        key={page}
        className={`fade mx-auto px-4 pt-4 pb-[calc(6.75rem+env(safe-area-inset-bottom))] sm:px-6 sm:pt-8 sm:pb-16 ${
          page === "#/" ? "max-w-[75rem]" : "max-w-[44rem]"
        }`}
      >
        <View />
      </main>

      {/* Mobile chunky floating pill bottom navigation */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 flex justify-center px-4 sm:hidden"
      >
        <ul className="dock-nav flex w-full max-w-[23rem] items-center justify-between gap-1 rounded-full p-1.5">
          {NAV.map(({ hash, label, icon }) => (
            <li key={hash} className="flex-1">
              <a
                href={hash}
                aria-current={page === hash ? "page" : undefined}
                className="flex h-13 w-full items-center justify-center gap-2 rounded-full px-3 text-[0.875rem] font-semibold text-nav-dock-ink transition-[background-color,color,transform] duration-200 hover:text-[#f5f7f0] active:scale-[0.95] aria-[current=page]:bg-accent aria-[current=page]:font-extrabold aria-[current=page]:text-on-accent"
              >
                <Icon name={icon} className="size-[1.15rem]" strokeWidth={2} />
                <span>{label}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

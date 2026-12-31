import { useSyncExternalStore, type ComponentType } from "react";
import { LeadsView } from "./views/LeadsView";
import { ScanView } from "./views/ScanView";
import { SettingsView } from "./views/SettingsView";

interface AppRoute {
  hash: string;
  label: string;
  View: ComponentType;
}

const SCAN: AppRoute = { hash: "#/scan", label: "Scan", View: ScanView };

const ROUTES: readonly AppRoute[] = [
  SCAN,
  { hash: "#/leads", label: "Leads", View: LeadsView },
  { hash: "#/settings", label: "Settings", View: SettingsView },
];

function subscribeToHash(listener: () => void): () => void {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

export function App() {
  const hash = useSyncExternalStore(subscribeToHash, () => window.location.hash);
  const current = ROUTES.find((route) => route.hash === hash) ?? SCAN;

  return (
    <div className="mx-auto min-h-dvh max-w-xl">
      <header className="px-4 pt-[max(1rem,env(safe-area-inset-top))] font-semibold text-accent">
        LeadLens
      </header>
      <main className="px-4 pt-4 pb-28">
        <current.View />
      </main>
      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)]"
      >
        <ul className="mx-auto flex max-w-xl">
          {ROUTES.map((route) => (
            <li key={route.hash} className="flex-1">
              <a
                href={route.hash}
                aria-current={route === current ? "page" : undefined}
                className="flex min-h-14 items-center justify-center border-t-2 border-transparent text-muted aria-[current=page]:border-accent aria-[current=page]:font-semibold aria-[current=page]:text-accent"
              >
                {route.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

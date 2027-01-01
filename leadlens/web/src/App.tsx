import { useEffect } from "react";
import { ConflictNotice } from "./components/ConflictNotice";
import { Icon, type IconName } from "./components/Icon";
import { Logo } from "./components/Logo";
import { UnreadableNotice } from "./components/UnreadableNotice";
import { GMAIL_OAUTH_STATE_KEY } from "./core/scheduled-mail";
import { useLeads } from "./leads";
import { useRoute, type Page } from "./route";
import { useSyncStatus } from "./sync";
import { useTeam } from "./team";
import { AnalyticsView } from "./views/AnalyticsView";
import { EventsView } from "./views/EventsView";
import { ImportView } from "./views/ImportView";
import { JoinView } from "./views/JoinView";
import { LandingView } from "./views/LandingView";
import { LeadsView } from "./views/LeadsView";
import { PrivacyView, TermsView } from "./views/LegalView";
import { RemindersView } from "./views/RemindersView";
import { ScanView } from "./views/ScanView";
import { SettingsView } from "./views/SettingsView";
import { TeamView } from "./views/TeamView";

const NAV: ReadonlyArray<{ hash: Page; label: string; icon: IconName }> = [
  { hash: "#/leads", label: "Leads", icon: "list" },
  { hash: "#/scan", label: "Scan", icon: "aperture" },
  { hash: "#/settings", label: "Settings", icon: "settings" },
];

const CardSettings = () => <SettingsView initialTab="card" />;
const PlansSettings = () => <SettingsView initialTab="plans" />;

const VIEWS = {
  "#/": LandingView,
  "#/leads": LeadsView,
  "#/reminders": RemindersView,
  "#/import": ImportView,
  "#/events": EventsView,
  "#/analytics": AnalyticsView,
  "#/team": TeamView,
  "#/join": JoinView,
  "#/scan": ScanView,
  "#/settings": SettingsView,
  "#/card": CardSettings,
  "#/plans": PlansSettings,
  "#/privacy": PrivacyView,
  "#/terms": TermsView,
} satisfies Record<Page, unknown>;

export function App() {
  const { page: requested } = useRoute();
  const hasLeads = useLeads().length > 0;
  // The start page introduces the app until the first lead is saved, then opens Scan.
  const page = requested === "#/" && hasLeads ? "#/scan" : requested;
  const leadsHref = useTeam()?.active ? "#/team" : "#/leads";
  const hrefOf = (hash: Page) => (hash === "#/leads" ? leadsHref : hash);
  // Events, Stats, Import and the team live under the Leads section; Card, Plans and legal pages live under Settings.
  const section =
    page === "#/reminders" ||
    page === "#/events" ||
    page === "#/analytics" ||
    page === "#/team" ||
    page === "#/import"
      ? "#/leads"
      : page === "#/card" || page === "#/plans" || page === "#/privacy" || page === "#/terms"
        ? "#/settings"
        : page;
  const View = VIEWS[page];

  useEffect(() => {
    // Route Google OAuth code callbacks back to Settings > Mail without dropping query params.
    const params = new URLSearchParams(window.location.search);
    const state = params.get("state");
    if (!state) return;
    try {
      const saved = window.sessionStorage.getItem(GMAIL_OAUTH_STATE_KEY);
      if (saved && saved === state && window.location.hash !== "#/settings?tab=mail") {
        window.location.hash = "#/settings?tab=mail";
      }
    } catch {
      // Storage may be blocked.
    }
  }, []);

  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would call as a cleanup.
    window.scrollTo(0, 0);
  }, [page]);

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-20 bg-bg/90 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex h-15 max-w-[75rem] items-center justify-between gap-3 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] sm:grid sm:h-18 sm:grid-cols-[1fr_auto_1fr] sm:px-6">
          <a
            href="#/"
            aria-label="LeadLens home"
            className="flex min-h-11 items-center justify-self-start rounded-full pr-2 transition-opacity hover:opacity-85"
          >
            <Logo />
          </a>

          {/* Desktop pill navigation */}
          <nav aria-label="Main" className="hidden sm:block">
            <ul className="dock-nav flex items-center gap-1 rounded-full p-1.5">
              {NAV.map(({ hash, label, icon }) => (
                <li key={hash}>
                  <a
                    href={hrefOf(hash)}
                    aria-current={section === hash ? "page" : undefined}
                    className="flex h-10 items-center gap-2 rounded-full px-5 text-[0.875rem] font-semibold text-nav-dock-ink transition-[background-color,color,transform] duration-150 hover:text-[#f5f7f0] active:scale-[0.97] aria-[current=page]:bg-accent aria-[current=page]:font-bold aria-[current=page]:text-on-accent"
                  >
                    <Icon name={icon} className="size-4" strokeWidth={2} />
                    {label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <StorageChip />
        </div>
      </header>

      <main
        key={page}
        className={`fade mx-auto pt-3 pr-[max(1rem,env(safe-area-inset-right))] pb-[calc(6.25rem+env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] sm:px-6 sm:pt-8 sm:pb-16 ${
          page === "#/" ? "max-w-[75rem]" : page === "#/team" ? "max-w-[64rem]" : page === "#/import" ? "max-w-[54rem]" : "max-w-[44rem]"
        }`}
      >
        <UnreadableNotice />
        <ConflictNotice />
        <View />
      </main>

      {/* Mobile chunky floating pill bottom navigation */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 flex justify-center pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] sm:hidden"
      >
        <ul className="dock-nav flex w-full max-w-[23rem] items-center justify-between gap-1 rounded-full p-1.5">
          {NAV.map(({ hash, label, icon }) => (
            <li key={hash} className="flex-1">
              <a
                href={hrefOf(hash)}
                aria-current={section === hash ? "page" : undefined}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-full px-3 text-[0.875rem] font-semibold text-nav-dock-ink transition-[background-color,color,transform] duration-200 hover:text-[#f5f7f0] active:scale-[0.95] aria-[current=page]:bg-accent aria-[current=page]:font-extrabold aria-[current=page]:text-on-accent"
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

/** Where the leads are: on this device, or also in the user's account. */
function StorageChip() {
  const status = useSyncStatus();
  if (status?.user && status.conflicts.length > 0) {
    return (
      <button
        type="button"
        className="btn min-h-11 justify-self-end border-warning/40 bg-warning/12 px-3 text-[0.75rem] text-warning"
        onClick={() => window.scrollTo(0, 0)}
      >
        Review changes
      </button>
    );
  }
  if (status?.hasLapsed) {
    return (
      <a
        href="#/settings"
        title="New leads are only saved on this device until you sign in again"
        className="btn min-h-11 justify-self-end border-warning/40 bg-warning/12 px-3 text-[0.75rem] text-warning"
      >
        Sign in to sync
      </a>
    );
  }
  const [title, short, long, color] = !status?.user
    ? ["Leads are stored locally on this device", "Local", "On this device", "bg-success"]
    : status.phase === "syncing"
      ? ["Leads are being synced", "Syncing", "Syncing", "bg-accent"]
      : status.phase !== "idle" || status.waiting > 0 || status.rejected.length > 0
        ? ["Some changes are only on this device so far", "Not synced", "Not synced yet", "bg-warning"]
        : ["Leads are saved in your account", "Synced", "Synced", "bg-success"];
  return (
    <p
      title={title}
      className="flex items-center gap-2 justify-self-end rounded-full border border-hairline bg-panel px-3 py-1.5 text-[0.75rem] font-bold text-text"
    >
      <span aria-hidden="true" className={`size-2 rounded-full ${color}`} />
      <span className="sm:hidden">{short}</span>
      <span className="hidden sm:inline">{long}</span>
    </p>
  );
}

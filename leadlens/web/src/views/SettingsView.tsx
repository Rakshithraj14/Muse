import type { OwnedTeam } from "@leadlens/shared";
import { useEffect, useRef, useState, type ComponentType, type KeyboardEvent } from "react";
import { AccountPanel } from "../components/AccountPanel";
import { CardEditorPanel } from "../components/CardEditorPanel";
import { CompanyProfilePanel } from "../components/CompanyProfilePanel";
import { CrmMappingPanel } from "../components/CrmMappingPanel";
import { EmailClientSetting } from "../components/EmailClientSetting";
import { Icon, type IconName } from "../components/Icon";
import { MessagesMatrixPanel } from "../components/MessagesMatrixPanel";
import { PlansPanel } from "../components/PlansPanel";
import { ScheduledMailPanel } from "../components/ScheduledMailPanel";
import { ScoringCriteriaPanel } from "../components/ScoringCriteriaPanel";
import { Segmented } from "../components/Segmented";
import { ShareBar } from "../components/ShareBar";
import { SocialLinks } from "../components/SocialLinks";
import { clearLocalAccountStorage } from "../core/account-data";
import { SITE_URL } from "../core/landing-content";
import { LEADLENS_SHARE_MESSAGE, LEADLENS_SHARE_TITLE } from "../core/social";
import { ApiError } from "../core/sync/api-client";
import { consentStore, useConsent } from "../consent";
import { downloadCsv, eventStore, leadStore, useEvents, useLeads } from "../leads";
import { planStore } from "../plan";
import { useRoute } from "../route";
import { browserStorage } from "../storage";
import { sync, useSyncStatus } from "../sync";
import { team } from "../team";
import { getTheme, setTheme, type Theme } from "../theme";

const THEMES: ReadonlyArray<{ value: Theme; label: string; icon: IconName }> = [
  { value: "dark", label: "Dark", icon: "moon" },
  { value: "light", label: "Light", icon: "sun" },
  { value: "system", label: "Device", icon: "monitor" },
];

/** Add a tab by adding a line here. */
const TABS: ReadonlyArray<{ id: string; label: string; Panel: ComponentType }> = [
  { id: "general", label: "General", Panel: GeneralTab },
  { id: "ai", label: "AI", Panel: CompanyProfilePanel },
  { id: "scoring", label: "Scoring", Panel: ScoringCriteriaPanel },
  { id: "messages", label: "Messages", Panel: MessagesMatrixPanel },
  { id: "mail", label: "Mail", Panel: ScheduledMailPanel },
  { id: "crm", label: "CRM", Panel: CrmSettingsTab },
  { id: "card", label: "Card", Panel: CardEditorPanel },
  { id: "plans", label: "Plans", Panel: PlansPanel },
  { id: "scanning", label: "Scanning", Panel: ScanningTab },
];

function CrmSettingsTab() {
  const leads = useLeads();
  const events = useEvents();
  return <CrmMappingPanel leads={leads} events={events} />;
}

export function SettingsView({ initialTab }: { initialTab?: string } = {}) {
  const { options } = useRoute();
  const requestedTab = initialTab ?? options.get("tab") ?? "general";
  const initialIndex = Math.max(0, TABS.findIndex((tab) => tab.id === requestedTab));
  const [selected, setSelected] = useState(initialIndex);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const { id, Panel } = TABS[selected]!;

  useEffect(() => {
    const idx = TABS.findIndex((tab) => tab.id === requestedTab);
    if (idx >= 0) setSelected(idx);
  }, [requestedTab]);

  function moveTab(event: KeyboardEvent) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (selected + step + TABS.length) % TABS.length;
    setSelected(next);
    tabs.current[next]?.focus();
  }

  return (
    <div className="space-y-5">
      <h1>Settings</h1>
      <div
        role="tablist"
        aria-label="Settings sections"
        className="-mx-4 flex [scrollbar-width:none] gap-1 overflow-x-auto px-4 sm:mx-0 sm:px-0"
        onKeyDown={moveTab}
      >
        <div className="flex w-max min-w-full justify-between gap-1 rounded-full border border-hairline bg-input p-1">
          {TABS.map((tab, index) => (
            <button
              key={tab.id}
              ref={(element) => {
                tabs.current[index] = element;
              }}
              type="button"
              role="tab"
              id={`tab-${tab.id}`}
              aria-controls="settings-panel"
              aria-selected={index === selected}
              tabIndex={index === selected ? 0 : -1}
              onClick={() => setSelected(index)}
              className="min-h-11 min-w-11 shrink-0 cursor-pointer rounded-full px-2.5 text-[0.8125rem] font-semibold whitespace-nowrap text-muted transition-[background-color,color,box-shadow] duration-150 hover:text-text aria-selected:bg-thumb aria-selected:font-bold aria-selected:text-text aria-selected:shadow-(--thumb-shadow) sm:flex-1 sm:px-3.5 sm:text-[0.875rem]"
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>
      <div
        key={id}
        role="tabpanel"
        id="settings-panel"
        aria-labelledby={`tab-${id}`}
        className="fade space-y-6 pt-1"
      >
        <Panel />
      </div>
    </div>
  );
}

function GeneralTab() {
  const leads = useLeads();
  const events = useEvents();
  const account = useSyncStatus();
  const isSignedIn = Boolean(account?.user);
  /** Signed out, but deletions here still reach the account at the next sign-in. */
  const isPaused = !isSignedIn && Boolean(account?.ownerEmail);
  const [theme, setSelectedTheme] = useState(getTheme);
  const [exported, setExported] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [accountDeleted, setAccountDeleted] = useState(false);
  const photos = leads.filter((lead) => lead.thumbnail).length;

  function chooseTheme(next: Theme) {
    setTheme(next);
    setSelectedTheme(next);
  }

  function exportCsv() {
    downloadCsv(leads, events);
    setExported(true);
    setTimeout(() => setExported(false), 2500);
  }

  function confirmDeleteAll() {
    leadStore.clear();
    setConfirmClear(false);
  }

  return (
    <>
      <AccountPanel />

      <section className="space-y-3">
        <h2>Appearance</h2>
        <Segmented label="Theme" options={THEMES} value={theme} onChange={chooseTheme} />
      </section>

      <EmailClientSetting />

      <section className="space-y-3">
        <h2>Storage &amp; export</h2>
        <div className="panel space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-[20px] border border-stat-hero-border bg-stat-hero-bg p-4 text-stat-hero-ink">
              <p className="numeral text-[2.75rem] text-lime-frame">{leads.length}</p>
              <p className="mt-1 text-[0.8125rem] font-semibold text-stat-hero-muted">
                {leads.length === 1 ? "Saved lead" : "Saved leads"}
              </p>
            </div>
            <div className="rounded-[20px] border border-hairline bg-panel-subtle p-4">
              <p className="numeral text-[2.75rem] text-text">{photos}</p>
              <p className="mt-1 text-[0.8125rem] font-semibold text-muted">
                {photos === 1 ? "Card photo" : "Card photos"}
              </p>
            </div>
          </div>

          <p className="text-[0.9375rem] leading-relaxed text-body">
            {isSignedIn
              ? "Leads are stored in this browser and in your account. Photos and posters stay in this browser only and are not included in CSV exports."
              : isPaused
                ? "Leads are stored in this browser. Changes reach your account when you sign in again. Photos and posters are not included in CSV exports."
                : "Leads are stored only in this browser. Clearing site data removes them, so export a CSV copy when you need a backup. Photos and posters are not included in CSV exports."}
          </p>

          <div className="flex flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              className="btn btn-primary flex-1"
              disabled={leads.length === 0}
              onClick={exportCsv}
            >
              <Icon
                name={exported ? "check" : "download"}
                className="size-4.5"
                strokeWidth={2.2}
              />
              {exported ? "CSV downloaded" : "Export CSV"}
            </button>
            <a href="#/import" className="btn flex-1">
              <Icon name="upload" className="size-4.5" strokeWidth={2} />
              Import CSV / Excel
            </a>
          </div>
          {exported && (
            <p role="status" className="sr-only">
              CSV export downloaded.
            </p>
          )}
        </div>
      </section>

      <section className="space-y-3">
        <h2>Share LeadLens</h2>
        <div className="panel space-y-4">
          <p className="rounded-[18px] border border-hairline bg-input px-4 py-3 text-[0.9375rem] leading-relaxed text-body">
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

      <SocialLinks variant="settings" />

      <section className="space-y-3">
        <h2>Privacy &amp; legal</h2>
        <div className="panel flex flex-wrap items-center justify-between gap-3">
          <p className="text-[0.875rem] text-body">
            Review how OCR, sync, AI processing, KV cache, and data retention work.
          </p>
          <div className="flex flex-wrap gap-2">
            <a href="#/privacy" className="btn min-h-10 px-4 text-xs">
              Privacy Policy
            </a>
            <a href="#/terms" className="btn min-h-10 px-4 text-xs">
              Terms
            </a>
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <h2>Danger zone</h2>
        {accountDeleted && (
          <div role="status" className="panel border-success/35 bg-success/10 text-[0.9375rem] font-semibold text-success">
            Your account, server records, uploaded photos, and local device data have been permanently deleted.
          </div>
        )}
        <div
          className="panel space-y-4 border-danger/30 bg-danger/6"
          onKeyDown={(event) => {
            if (event.key === "Escape" && confirmClear) setConfirmClear(false);
          }}
        >
          <div className="space-y-1">
            <p className="font-heading text-[1.0625rem] font-extrabold text-text">
              Delete all leads
            </p>
            <p className="text-[0.9375rem] text-body">
              {isSignedIn
                ? "Permanently removes every saved lead and card photo from your account and all your devices. Events are kept."
                : isPaused
                  ? "Permanently removes every saved lead and card photo from this device, and from your account and all your devices once you sign in here again. Events are kept."
                  : "Permanently removes every saved lead and card photo from this device. Events are kept."}
            </p>
          </div>
          {confirmClear ? (
            <div className="fade flex flex-wrap items-center gap-2.5 pt-1">
              <button type="button" className="btn btn-danger-solid" onClick={confirmDeleteAll}>
                Delete {leads.length} {leads.length === 1 ? "lead" : "leads"}
              </button>
              <button type="button" className="btn" onClick={() => setConfirmClear(false)}>
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-danger"
              disabled={leads.length === 0}
              onClick={() => setConfirmClear(true)}
            >
              <Icon name="trash" className="size-4.5" strokeWidth={2} />
              Delete all leads
            </button>
          )}
        </div>
        {isSignedIn && <DeleteAccountCard onDeleted={() => setAccountDeleted(true)} />}
      </section>
    </>
  );
}

function DeleteAccountCard({ onDeleted }: { onDeleted: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [blockingTeams, setBlockingTeams] = useState<OwnedTeam[]>([]);
  const [selectedTeams, setSelectedTeams] = useState<Record<string, boolean>>({});

  function reset() {
    setConfirming(false);
    setBusy(false);
    setError("");
    setBlockingTeams([]);
    setSelectedTeams({});
  }

  function toggleTeam(id: string) {
    setSelectedTeams((current) => ({ ...current, [id]: !current[id] }));
  }

  async function confirmDeleteAccount() {
    const token = sync?.getToken();
    if (!token || !sync) {
      setError("Your session expired. Sign in again to delete your account.");
      return;
    }
    const chosenTeams = blockingTeams.filter((item) => selectedTeams[item.id]).map((item) => item.id);
    setBusy(true);
    setError("");
    try {
      await sync.getApi().deleteAccount(token, chosenTeams);
      clearLocalAccountStorage(browserStorage);
      sync.forgetAccount();
      leadStore.notify();
      eventStore.notify();
      consentStore.clear();
      planStore.storageChanged();
      team?.storageChanged();
      reset();
      onDeleted();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.code === "owns_teams") {
        setBlockingTeams(err.teams);
        setError(err.message);
      } else {
        setError(
          err instanceof ApiError
            ? err.message
            : "Could not delete your account. Your data was not wiped. Check your connection and try again.",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  const allBlockingSelected =
    blockingTeams.length === 0 || blockingTeams.every((item) => Boolean(selectedTeams[item.id]));

  return (
    <div
      className="panel space-y-4 border-danger/40 bg-danger/8"
      onKeyDown={(event) => {
        if (event.key === "Escape" && confirming && !busy) reset();
      }}
    >
      <div className="space-y-1">
        <p className="font-heading text-[1.0625rem] font-extrabold text-text">Delete account</p>
        <p className="text-[0.9375rem] text-body">
          Permanently wipes your account, synced leads, events, scan history, visiting card,
          follow-ups, uploaded R2 photos, and local browser data. This cannot be undone.
        </p>
      </div>

      {!confirming ? (
        <button type="button" className="btn btn-danger" onClick={() => setConfirming(true)}>
          <Icon name="trash" className="size-4.5" strokeWidth={2} />
          Delete account
        </button>
      ) : (
        <div className="fade space-y-3 pt-1">
          {blockingTeams.length > 0 && (
            <div className="space-y-2.5 rounded-[18px] border border-warning/45 bg-warning/10 p-3.5 text-[0.875rem]">
              <p className="font-bold text-text">
                You own teams with other members
              </p>
              <p className="text-body">
                Hand a team over in{" "}
                <a href="#/team?tab=people" className="font-bold text-accent-text underline underline-offset-2">
                  Team &rarr; People
                </a>
                , or select the teams below to permanently delete them for everyone.
              </p>
              <ul className="space-y-2">
                {blockingTeams.map((item) => (
                  <li key={item.id}>
                    <label className="flex cursor-pointer items-center gap-2.5 font-semibold text-text">
                      <input
                        type="checkbox"
                        className="size-4 shrink-0 accent-danger"
                        checked={Boolean(selectedTeams[item.id])}
                        onChange={() => toggleTeam(item.id)}
                      />
                      <span>
                        Delete &ldquo;{item.name}&rdquo; ({item.memberCount}{" "}
                        {item.memberCount === 1 ? "member" : "members"})
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {error && (
            <p role="alert" className="text-[0.875rem] font-semibold text-danger">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              className="btn btn-danger-solid"
              disabled={busy || !allBlockingSelected}
              onClick={() => void confirmDeleteAccount()}
            >
              {busy
                ? "Deleting..."
                : blockingTeams.length > 0
                  ? "Delete account & selected teams"
                  : "Permanently delete account"}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={reset}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const SCANNING_ITEMS: ReadonlyArray<{ icon: IconName; num: string; title: string; body: string }> = [
  {
    icon: "lock",
    num: "01",
    title: "Your photos stay here",
    body: "Cards and badges are read right on this device. Only AI review sends a card photo to be read, and only when you ask for it.",
  },
  {
    icon: "wifi",
    num: "02",
    title: "First scan needs internet",
    body: "LeadLens downloads its text reader engine (about 4 MB) the first time you scan a photo.",
  },
  {
    icon: "eye",
    num: "03",
    title: "Tips for accurate reads",
    body: "Use sharp, evenly lit photos of English text. Lay the card on a darker surface so LeadLens can find and crop it for you.",
  },
  {
    icon: "qrCode",
    num: "04",
    title: "QR codes too",
    body: "Point the camera at a contact QR code and the details fill in by themselves. Codes are read on this device and links inside them are never opened.",
  },
  {
    icon: "mic",
    num: "05",
    title: "Voice notes use your browser",
    body: "Your browser turns speech into text and may send the audio to its own service to do so. LeadLens never records or keeps it.",
  },
];

function ScanningTab() {
  const consent = useConsent();
  const hasAiConsent = Boolean(consent.aiPhotoConsentAt);
  return (
    <div className="space-y-3.5">
      {SCANNING_ITEMS.map(({ icon, num, title, body }) => (
        <section key={title} className="panel flex items-start gap-4">
          <div className="flex flex-col items-center gap-1.5">
            <span className="avatar-tile size-11">
              <Icon name={icon} className="size-5" strokeWidth={2} />
            </span>
            <span className="numeral text-[0.75rem] text-muted">{num}</span>
          </div>
          <div className="space-y-1 pt-0.5">
            <h2>{title}</h2>
            <p className="text-[0.9375rem] leading-relaxed text-body">{body}</p>
          </div>
        </section>
      ))}
      <section className="panel space-y-3">
        <div className="space-y-1">
          <h2>AI photo processing consent</h2>
          <p className="text-[0.9375rem] leading-relaxed text-body">
            {hasAiConsent
              ? "You allowed sending cropped card photos to AI review (GPUNET, or Gemini if configured). Revoking asks again before the next AI photo send."
              : "LeadLens will ask for your confirmation before sending any card photo to AI review."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {hasAiConsent && (
            <button
              type="button"
              className="btn min-h-10 px-4 text-xs"
              onClick={() => consentStore.revokeAiPhotoConsent()}
            >
              Revoke AI photo consent
            </button>
          )}
          <a href="#/privacy" className="btn min-h-10 px-4 text-xs">
            Read Privacy Policy
          </a>
        </div>
      </section>
    </div>
  );
}

import { useRef, useState, type ComponentType, type KeyboardEvent } from "react";
import { Icon, type IconName } from "../components/Icon";
import { Segmented } from "../components/Segmented";
import { downloadCsv, leadStore, useLeads } from "../leads";
import { getTheme, setTheme, type Theme } from "../theme";

const THEMES: ReadonlyArray<{ value: Theme; label: string; icon: IconName }> = [
  { value: "dark", label: "Dark", icon: "moon" },
  { value: "light", label: "Light", icon: "sun" },
  { value: "system", label: "Device", icon: "monitor" },
];

/** Add a tab by adding a line here. */
const TABS: ReadonlyArray<{ id: string; label: string; Panel: ComponentType }> = [
  { id: "general", label: "General", Panel: GeneralTab },
  { id: "scanning", label: "Scanning", Panel: ScanningTab },
];

export function SettingsView() {
  const [selected, setSelected] = useState(0);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const { id, Panel } = TABS[selected]!;

  function moveTab(event: KeyboardEvent) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (selected + step + TABS.length) % TABS.length;
    setSelected(next);
    tabs.current[next]?.focus();
  }

  return (
    <div>
      <h1>Settings</h1>
      <div
        role="tablist"
        aria-label="Settings sections"
        className="mt-4 flex gap-6 border-b border-hairline"
        onKeyDown={moveTab}
      >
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
            className="-mb-px min-h-11 cursor-pointer border-b-2 border-transparent text-[0.9375rem] font-medium text-muted transition-colors hover:text-text aria-selected:border-accent aria-selected:font-bold aria-selected:text-text"
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div
        key={id}
        role="tabpanel"
        id="settings-panel"
        aria-labelledby={`tab-${id}`}
        className="fade space-y-7 pt-6"
      >
        <Panel />
      </div>
    </div>
  );
}

function GeneralTab() {
  const leads = useLeads();
  const [theme, setSelectedTheme] = useState(getTheme);
  const [exported, setExported] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const photos = leads.filter((lead) => lead.thumbnail).length;

  function chooseTheme(next: Theme) {
    setTheme(next);
    setSelectedTheme(next);
  }

  function exportCsv() {
    downloadCsv(leads);
    setExported(true);
    setTimeout(() => setExported(false), 2500);
  }

  function confirmDeleteAll() {
    leadStore.clear();
    setConfirmClear(false);
  }

  return (
    <>
      <section className="space-y-3">
        <h2>Appearance</h2>
        <Segmented label="Theme" options={THEMES} value={theme} onChange={chooseTheme} />
      </section>

      <section className="space-y-3">
        <h2>Storage &amp; export</h2>
        <div className="panel space-y-4">
          <div className="flex items-center gap-3.5">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-hairline bg-accent-soft text-accent-text">
              <Icon name="smartphone" className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-bold text-text">On this device</p>
              <p className="text-sm text-muted tabular-nums">
                {leads.length} {leads.length === 1 ? "lead" : "leads"} · {photos}{" "}
                {photos === 1 ? "photo" : "photos"}
              </p>
            </div>
          </div>
          <p className="text-[0.9375rem] leading-relaxed">
            Leads are stored only in this browser. Clearing site data removes them, so export a CSV
            copy when you need a backup. Card photos are not included in CSV exports.
          </p>
          <div className="space-y-2">
            <button
              type="button"
              className="btn w-full"
              disabled={leads.length === 0}
              onClick={exportCsv}
            >
              <Icon
                name={exported ? "check" : "download"}
                className={`size-4.5 ${exported ? "text-success" : ""}`}
              />
              {exported ? "CSV downloaded" : "Export CSV"}
            </button>
            {exported && (
              <p role="status" className="sr-only">
                CSV export downloaded.
              </p>
            )}
          </div>
        </div>
      </section>

      <section className="space-y-3">
        <h2>Danger zone</h2>
        <div
          className="panel space-y-3.5 border-danger/25 bg-danger/5"
          onKeyDown={(event) => {
            if (event.key === "Escape" && confirmClear) setConfirmClear(false);
          }}
        >
          <div className="space-y-1">
            <p className="font-bold text-text">Delete all leads</p>
            <p className="text-[0.9375rem] text-body">
              Permanently removes every saved lead and photo from this device.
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
              <Icon name="trash" className="size-4.5" />
              Delete all leads
            </button>
          )}
        </div>
      </section>
    </>
  );
}

const SCANNING_ITEMS: ReadonlyArray<{ icon: IconName; title: string; body: string }> = [
  {
    icon: "lock",
    title: "Your photos stay here",
    body: "Cards and badges are processed right on this device. Images are never uploaded to a server.",
  },
  {
    icon: "wifi",
    title: "First scan needs internet",
    body: "LeadLens downloads its text reader engine (about 4 MB) the first time you scan a photo.",
  },
  {
    icon: "eye",
    title: "Tips for accurate reads",
    body: "Use sharp, evenly lit, upright photos in English. LeadLens automatically adapts the crop frame for landscape cards and portrait badges.",
  },
];

function ScanningTab() {
  return (
    <div className="space-y-3">
      {SCANNING_ITEMS.map(({ icon, title, body }) => (
        <section key={title} className="panel flex items-start gap-3.5">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-hairline bg-accent-soft text-accent-text">
            <Icon name={icon} className="size-5" />
          </span>
          <div className="space-y-1">
            <h2>{title}</h2>
            <p className="text-[0.9375rem] leading-relaxed">{body}</p>
          </div>
        </section>
      ))}
    </div>
  );
}

import { useRef, useState, type ComponentType, type KeyboardEvent } from "react";
import { Icon } from "../components/Icon";
import { Segmented } from "../components/Segmented";
import { downloadCsv, leadStore, useLeads } from "../leads";
import { getTheme, setTheme, type Theme } from "../theme";

const THEMES: ReadonlyArray<{ value: Theme; label: string }> = [
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
  { value: "system", label: "Match device" },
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
            className="-mb-px min-h-12 cursor-pointer border-b-2 border-transparent font-medium text-muted transition-colors hover:text-text aria-selected:border-accent aria-selected:font-bold aria-selected:text-text"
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
        className="fade space-y-8 pt-7"
      >
        <Panel />
      </div>
    </div>
  );
}

function GeneralTab() {
  const leads = useLeads();
  const [theme, setSelectedTheme] = useState(getTheme);
  const photos = leads.filter((lead) => lead.thumbnail).length;

  function chooseTheme(next: Theme) {
    setTheme(next);
    setSelectedTheme(next);
  }

  function deleteAll() {
    if (window.confirm(`Delete all ${leads.length} leads? This cannot be undone.`)) {
      leadStore.clear();
    }
  }

  return (
    <>
      <section className="space-y-3">
        <h2>Theme</h2>
        <Segmented label="Theme" options={THEMES} value={theme} onChange={chooseTheme} />
      </section>

      <section className="space-y-3">
        <h2>Storage and export</h2>
        <div className="panel space-y-4">
          <div className="flex items-center gap-3">
            <Icon name="smartphone" className="size-6 text-accent-text" />
            <div>
              <p className="font-bold text-text">On this device</p>
              <p className="text-sm text-muted tabular-nums">
                {leads.length} {leads.length === 1 ? "lead" : "leads"}, {photos} with a card photo
              </p>
            </div>
          </div>
          <p>
            Leads are stored only in this browser. Clearing its site data deletes them, so export a
            CSV to keep a copy. The CSV does not include card photos.
          </p>
          <button
            type="button"
            className="btn w-full"
            disabled={leads.length === 0}
            onClick={() => downloadCsv(leads)}
          >
            <Icon name="download" />
            Export CSV
          </button>
        </div>
      </section>

      <section className="space-y-3">
        <h2>Delete leads</h2>
        <p>This removes every lead and card photo from this device.</p>
        <button
          type="button"
          className="btn btn-danger"
          disabled={leads.length === 0}
          onClick={deleteAll}
        >
          <Icon name="trash" />
          Delete all leads
        </button>
      </section>
    </>
  );
}

function ScanningTab() {
  return (
    <>
      <section className="space-y-2">
        <h2>Your photos stay here</h2>
        <p>Cards are read on this device. Photos are never uploaded.</p>
      </section>
      <section className="space-y-2">
        <h2>The first scan needs internet</h2>
        <p>LeadLens downloads its text reader, about 4 MB, the first time you read a card.</p>
      </section>
      <section className="space-y-2">
        <h2>What reads well</h2>
        <p>
          Sharp, upright cards in English. Blurred, tilted or heavily styled cards often need
          correcting by hand.
        </p>
      </section>
    </>
  );
}

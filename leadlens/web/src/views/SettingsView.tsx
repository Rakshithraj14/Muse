import { useState } from "react";
import { leadStore, useLeads } from "../leads";
import { getTheme, setTheme, type Theme } from "../theme";

const THEMES: ReadonlyArray<{ value: Theme; label: string }> = [
  { value: "system", label: "Match device" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function SettingsView() {
  const leads = useLeads();
  const [theme, setSelectedTheme] = useState(getTheme);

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
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold">Settings</h1>

      <fieldset>
        <legend className="font-semibold">Appearance</legend>
        {THEMES.map(({ value, label }) => (
          <label key={value} className="flex min-h-11 items-center gap-3">
            <input
              type="radio"
              name="theme"
              className="size-5 accent-accent"
              checked={theme === value}
              onChange={() => chooseTheme(value)}
            />
            {label}
          </label>
        ))}
      </fieldset>

      <section className="space-y-3">
        <h2 className="font-semibold">Your data</h2>
        <p className="text-muted">
          Leads are stored only in this browser. Clearing its site data deletes them, so export a
          CSV from Leads to keep a copy. The CSV does not include card photos.
        </p>
        <button
          type="button"
          className="btn btn-danger"
          disabled={leads.length === 0}
          onClick={deleteAll}
        >
          Delete all leads
        </button>
      </section>
    </div>
  );
}

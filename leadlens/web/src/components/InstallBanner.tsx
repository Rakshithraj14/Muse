import { dismissInstall, install, useInstallOffer } from "../install";
import { Icon } from "./Icon";

/** Only shown where the browser can install the app, until the user says yes or no. */
export function InstallBanner() {
  const canInstall = useInstallOffer();
  if (!canInstall) return null;
  return (
    <aside
      aria-label="Install LeadLens"
      className="fade flex items-center gap-3 rounded-[22px] border border-hairline bg-panel py-2.5 pr-2 pl-4"
    >
      <Icon name="smartphone" className="size-5 text-accent-text" strokeWidth={2} />
      <p className="min-w-0 flex-1 text-[0.875rem] font-semibold text-text">
        Keep LeadLens on your home screen
      </p>
      <button
        type="button"
        className="btn min-h-11 px-4 text-sm"
        onClick={() => {
          install().catch((error: unknown) => console.warn("Installing failed.", error));
        }}
      >
        Install
      </button>
      <button type="button" className="icon-btn" aria-label="Not now" onClick={dismissInstall}>
        <Icon name="x" className="size-4" strokeWidth={2} />
      </button>
    </aside>
  );
}

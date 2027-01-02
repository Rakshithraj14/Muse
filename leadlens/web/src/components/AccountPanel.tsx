import { useState } from "react";
import type { SignInResult, SyncStatus } from "../core/sync/sync-client";
import { ApiError } from "../core/sync/api-client";
import { download } from "../download";
import { titleOf, useEvents, useLeads } from "../leads";
import { sync, syncConfig, useSyncStatus } from "../sync";
import { GoogleButton } from "./GoogleButton";
import { Icon } from "./Icon";

/** Sign-in and sync, in Settings. Shows nothing while accounts are switched off. */
export function AccountPanel() {
  const status = useSyncStatus();
  if (!status) return null;
  return (
    <section className="space-y-3">
      <h2>Account</h2>
      <div className="panel space-y-4">{status.user ? <SignedIn status={status} /> : <SignIn status={status} />}</div>
    </section>
  );
}

/** Also shown to someone who opens a team invite while signed out. */
export function SignIn({ status }: { status: SyncStatus }) {
  const leadCount = useLeads().length;
  const [isBusy, setIsBusy] = useState(false);
  const [result, setResult] = useState<SignInResult | null>(null);

  async function signIn(credential: string) {
    setIsBusy(true);
    setResult(null);
    setResult(await sync!.signIn(credential));
    setIsBusy(false);
  }

  if (result?.kind === "other-account") {
    return (
      <div role="alert" className="space-y-4">
        <div className="space-y-1 wrap-anywhere">
          <p className="font-heading text-[1.0625rem] font-extrabold text-text">Use another account?</p>
          <p className="text-[0.9375rem] text-body">
            The leads on this device belong to {result.ownerEmail}. If you continue, they are also
            added to {result.email}.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <button type="button" className="btn btn-primary" onClick={() => setResult(result.accept())}>
            Add them and continue
          </button>
          <button type="button" className="btn" onClick={() => setResult(null)}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="space-y-1 wrap-anywhere">
        <p className="font-heading text-[1.0625rem] font-extrabold text-text">
          {status.ownerEmail ? "Sign in again to keep syncing" : "Your leads on every device"}
        </p>
        <p className="text-[0.9375rem] leading-relaxed text-body">
          {status.ownerEmail
            ? `You were signed in as ${status.ownerEmail}. ${waitingText(status.waiting)}`
            : `Signing in copies ${leadCount === 0 ? "your leads" : leadCount === 1 ? "the lead" : `the ${leadCount} leads`} and events on this device to your account and keeps them up to date. Photos stay on this device.`}
        </p>
      </div>
      {/* Hidden, not removed: Google's button would load again. */}
      <div hidden={isBusy}>
        <GoogleButton clientId={syncConfig!.googleClientId} onCredential={signIn} />
      </div>
      {isBusy && (
        <p role="status" className="flex min-h-11 items-center gap-2.5 text-[0.9375rem] font-semibold text-text">
          <Icon name="rotateCw" className="size-4.5 animate-spin" strokeWidth={2.2} />
          Signing in
        </p>
      )}
      {result?.kind === "failed" && (
        <p role="alert" className="text-[0.875rem] font-semibold text-danger">
          {result.message}
        </p>
      )}
      <p className="text-[0.8125rem] text-muted">
        By signing in, you agree to our{" "}
        <a href="#/terms" className="font-semibold text-accent-text underline underline-offset-2">
          Terms
        </a>{" "}
        and{" "}
        <a href="#/privacy" className="font-semibold text-accent-text underline underline-offset-2">
          Privacy Policy
        </a>
        .
      </p>
    </>
  );
}

function waitingText(waiting: number): string {
  if (waiting === 0) return "Your leads are still on this device.";
  return waiting === 1 ? "1 change is waiting to be saved." : `${waiting} changes are waiting to be saved.`;
}

function SignedIn({ status }: { status: SyncStatus }) {
  const { user, phase, rejected } = status;
  const leads = useLeads();
  const events = useEvents();
  const [exportBusy, setExportBusy] = useState<"json" | "csv" | null>(null);
  const [exportMessage, setExportMessage] = useState("");
  const [exportError, setExportError] = useState("");
  const nameOf = ({ table, id }: SyncStatus["rejected"][number]) => {
    if (table === "events") return events.find((event) => event.id === id)?.name ?? "";
    const lead = leads.find((item) => item.id === id);
    return lead ? titleOf(lead) : "";
  };

  async function downloadAccountData(format: "json" | "csv") {
    const token = sync?.getToken();
    if (!token || !sync) {
      setExportError("Session expired. Sign in again to download your data.");
      return;
    }
    setExportBusy(format);
    setExportMessage("");
    setExportError("");
    try {
      const blob = await sync.getApi().exportAccount(token, format);
      download(blob, `leadlens-account.${format}`);
      setExportMessage(`${format.toUpperCase()} account export downloaded.`);
    } catch (error) {
      setExportError(
        error instanceof ApiError
          ? error.message
          : "Could not download your data. Check your connection and try again.",
      );
    } finally {
      setExportBusy(null);
    }
  }

  return (
    <>
      <div className="flex items-center gap-3">
        <span aria-hidden="true" className="avatar-tile size-12 text-[1.125rem]">
          {(user!.name || user!.email).slice(0, 1).toUpperCase()}
        </span>
        <div className="min-w-0 flex-1 wrap-anywhere">
          <p className="font-bold text-text">{user!.name || user!.email}</p>
          {user!.name && <p className="text-[0.8125rem] font-medium text-muted">{user!.email}</p>}
        </div>
      </div>
      <p role="status" className="text-[0.9375rem] text-body">
        {describe(status)}
      </p>
      {rejected.length > 0 && (
        <div className="space-y-1 rounded-[18px] border border-warning/40 bg-warning/8 px-4 py-3 text-[0.875rem]">
          <p className="font-bold text-text">Saved on this device only</p>
          <p className="text-body">
            The account does not accept these as they are. Edit them to try again.
          </p>
          <ul className="space-y-1">
            {rejected.map((item) => (
              <li key={item.id}>
                <span className="font-semibold text-text">{nameOf(item)}</span>
                {item.message && <span className="text-body">: {item.message}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-wrap gap-2.5">
        <button type="button" className="btn" disabled={phase === "syncing"} onClick={() => sync!.syncNow()}>
          <Icon name="rotateCw" className="size-4.5" strokeWidth={2} />
          Sync now
        </button>
        <button type="button" className="btn btn-quiet min-h-12" onClick={() => sync!.signOut()}>
          Sign out
        </button>
      </div>
      <div className="space-y-2 border-t border-hairline pt-4">
        <p className="text-[0.8125rem] font-bold text-text">Download your account data</p>
        <p className="text-[0.8125rem] text-muted">
          Includes synced leads, events, scans, visiting card, follow-ups, billing, and team memberships.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn min-h-10 px-4 text-xs"
            disabled={exportBusy !== null}
            onClick={() => void downloadAccountData("json")}
          >
            <Icon name="download" className="size-3.5" strokeWidth={2.2} />
            {exportBusy === "json" ? "Downloading..." : "Export JSON"}
          </button>
          <button
            type="button"
            className="btn min-h-10 px-4 text-xs"
            disabled={exportBusy !== null}
            onClick={() => void downloadAccountData("csv")}
          >
            <Icon name="download" className="size-3.5" strokeWidth={2.2} />
            {exportBusy === "csv" ? "Downloading..." : "Export CSV"}
          </button>
        </div>
        {exportMessage && (
          <p role="status" className="text-[0.8125rem] font-semibold text-success">
            {exportMessage}
          </p>
        )}
        {exportError && (
          <p role="alert" className="text-[0.8125rem] font-semibold text-danger">
            {exportError}
          </p>
        )}
      </div>
      <p className="text-[0.8125rem] text-muted">Signing out keeps your leads on this device.</p>
    </>
  );
}

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

function describe({ phase, waiting, rejected, lastSyncedAt }: SyncStatus): string {
  if (phase === "syncing") return "Syncing...";
  if (phase === "offline") return `No connection. ${waitingText(waiting)} Syncing goes on by itself.`;
  if (phase === "server-trouble") return `The server has a problem. ${waitingText(waiting)} Syncing goes on by itself.`;
  if (phase === "failed") return `Syncing failed. This device's storage may be full. ${waitingText(waiting)}`;
  if (waiting > 0) return waitingText(waiting);
  const saved = rejected.length > 0 ? "Everything else is saved." : "Everything is saved.";
  return lastSyncedAt ? `${saved} Last synced at ${timeFormat.format(lastSyncedAt)}.` : saved;
}

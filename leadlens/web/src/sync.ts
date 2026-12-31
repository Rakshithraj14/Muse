import { useSyncExternalStore } from "react";
import { ApiClient } from "./core/sync/api-client";
import { readSyncConfig } from "./core/sync/config";
import { SyncClient, type SyncStatus } from "./core/sync/sync-client";
import { eventStore, leadStore } from "./leads";
import { browserStorage } from "./storage";

/**
 * How often other devices' changes are fetched while the app is in view. Has to stay above
 * `sync`, which uses it as soon as this file is loaded.
 */
const POLL_MS = 5 * 60_000;

export const syncConfig = readSyncConfig(import.meta.env);

/** Null while accounts are switched off, which they are by default. Then nothing here runs. */
export const sync = syncConfig ? startSync(syncConfig.apiUrl) : null;

function startSync(apiUrl: string): SyncClient {
  const client = new SyncClient({
    storage: browserStorage,
    leads: leadStore,
    events: eventStore,
    api: new ApiClient(apiUrl),
    // Needs HTTPS. Without it, two tabs may send the same change, which the API allows.
    exclusive: (work) => navigator.locks?.request("leadlens.sync", work) ?? work(),
  });
  const syncIfVisible = () => {
    if (document.visibilityState === "visible") client.syncNow();
  };
  window.addEventListener("online", client.syncNow);
  document.addEventListener("visibilitychange", syncIfVisible);
  window.addEventListener("storage", () => client.storageChanged());
  setInterval(syncIfVisible, POLL_MS);
  client.syncNow();
  return client;
}

const noChanges = () => () => {};

/** Null while accounts are switched off. */
export function useSyncStatus(): SyncStatus | null {
  return useSyncExternalStore(sync?.subscribe ?? noChanges, () => sync?.getStatus() ?? null);
}

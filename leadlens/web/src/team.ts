import { useSyncExternalStore } from "react";
import { TeamStore, type TeamStatus } from "./core/team-store";
import { leadStore } from "./leads";
import { browserStorage } from "./storage";
import { sync } from "./sync";

/** A little less than the time between two syncs, so that every one of them asks. */
export const RECHECK_MS = 4 * 60_000;

/** Null while accounts are switched off. */
export const team = sync ? startTeam(sync) : null;

function startTeam(client: NonNullable<typeof sync>): TeamStore {
  const store = new TeamStore({
    storage: browserStorage,
    api: client.getApi(),
    session: () => {
      const user = client.getStatus().user;
      const token = client.getToken();
      return user && token ? { token, userId: user.id } : null;
    },
    accountId: () => client.getStatus().accountId,
    hasLead: (id) => leadStore.list().some((lead) => lead.id === id),
    // Notices that the session is no longer accepted, and asks to sign in again.
    onSignedOut: () => client.syncNow(),
    onLeadsChanged: () => client.syncNow(),
  });
  let lastSyncedAt: number | null = null;
  client.subscribe(() => {
    store.sessionChanged();
    const syncedAt = client.getStatus().lastSyncedAt;
    if (syncedAt === lastSyncedAt) return;
    lastSyncedAt = syncedAt;
    // A lead can only be shared once it is in the account.
    void store.drain();
    store.refreshAfter(RECHECK_MS);
  });
  const reload = () => void store.reload();
  window.addEventListener("online", reload);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") reload();
  });
  window.addEventListener("storage", () => store.storageChanged());
  store.sessionChanged();
  return store;
}

const noChanges = () => () => {};

/** Null while there is nothing to show: accounts or teams are off, or nobody is signed in. */
export function useTeam(): TeamStatus | null {
  const status = useSyncExternalStore(team?.subscribe ?? noChanges, () => team?.getStatus() ?? null);
  return status?.isAvailable ? status : null;
}

/** The team that scans go to, or null for the personal space. */
export function useScanTeam(): { id: string; name: string } | null {
  return useSyncExternalStore(team?.subscribe ?? noChanges, () => team?.destination() ?? null);
}

/** Switches to a workspace, or to the personal space with null. */
export function selectSpace(workspaceId: string | null): void {
  try {
    team?.select(workspaceId);
  } catch (error) {
    console.warn("The choice of space could not be stored.", error);
  }
}

import { useSyncExternalStore } from "react";
import { PlanStore, type PlanStatus } from "./core/plan-store";
import { browserStorage } from "./storage";
import { sync } from "./sync";
import { team } from "./team";

/** A little less than the time between two syncs, so that every one of them asks. */
const RECHECK_MS = 4 * 60_000;

export const planStore = startPlan();

function startPlan(): PlanStore {
  const store = new PlanStore({
    storage: browserStorage,
    api: sync?.getApi() ?? null,
    session: () => {
      const user = sync?.getStatus().user;
      const token = sync?.getToken();
      return user && token ? { token, userId: user.id, plan: user.plan } : null;
    },
    accountId: () => sync?.getStatus().accountId ?? null,
  });
  window.addEventListener("storage", () => store.storageChanged());
  if (!sync) return store;

  sync.subscribe(() => {
    store.sessionChanged();
    store.refreshAfter(RECHECK_MS);
  });
  window.addEventListener("online", () => void store.refresh());
  // Such as back from paying, or from the page where the owner renewed.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void store.refresh();
  });
  // Joining a team, leaving it and the end of its plan all change what the user may do.
  const teamsNow = () => team?.getStatus().workspaces?.map(({ id, plan }) => `${id} ${plan}`).join() ?? null;
  let teams = teamsNow();
  team?.subscribe(() => {
    const next = teamsNow();
    if (next === teams) return;
    teams = next;
    if (next !== null) void store.refresh();
  });
  store.sessionChanged();
  return store;
}

export function usePlan(): PlanStatus {
  return useSyncExternalStore(planStore.subscribe, planStore.getStatus);
}

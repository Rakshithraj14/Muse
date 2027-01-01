import { useSyncExternalStore } from "react";
import { createScoringCriteriaStore } from "./core/scoring-store";
import { browserStorage } from "./storage";

export const scoringStore = createScoringCriteriaStore(browserStorage);

export function useScoringCriteria() {
  return useSyncExternalStore(scoringStore.subscribe, scoringStore.get, scoringStore.get);
}

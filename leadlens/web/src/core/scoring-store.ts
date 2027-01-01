import type { ScoringCriteriaConfig } from "@leadlens/shared";
import { scoringCriteriaConfigSchema } from "@leadlens/shared/schemas";
import { defaultScoringConfig } from "@leadlens/shared/scoring";

export const SCORING_STORAGE_KEY = "leadlens.scoringCriteria.v1";

export interface ScoringCriteriaStore {
  get: () => ScoringCriteriaConfig;
  set: (config: ScoringCriteriaConfig) => boolean;
  reset: () => boolean;
  subscribe: (listener: () => void) => () => void;
  notify: () => void;
}

/** Reactive local store for scoring criteria summing to 100. Works offline and signed out. */
export function createScoringCriteriaStore(
  storage: Storage,
  key = SCORING_STORAGE_KEY,
): ScoringCriteriaStore {
  const listeners = new Set<() => void>();
  let memoryValue: ScoringCriteriaConfig | null = null;
  let cachedRaw: string | null | undefined = undefined;
  let cachedValue: ScoringCriteriaConfig | null = null;

  function readStorage(): ScoringCriteriaConfig {
    let raw: string | null = null;
    try {
      raw = storage.getItem(key);
    } catch {
      // Storage unavailable: keep a stable cached default snapshot for useSyncExternalStore.
    }
    if (cachedValue !== null && raw === cachedRaw) return cachedValue;
    cachedRaw = raw;
    if (!raw) {
      cachedValue = defaultScoringConfig();
      return cachedValue;
    }
    try {
      const parsed = scoringCriteriaConfigSchema.safeParse(JSON.parse(raw));
      if (parsed.success) {
        cachedValue = parsed.data;
        return cachedValue;
      }
    } catch {
      // Corrupted JSON falls back cleanly to a stable default snapshot.
    }
    cachedValue = defaultScoringConfig();
    return cachedValue;
  }

  function notify() {
    for (const listener of listeners) listener();
  }

  return {
    get() {
      return memoryValue ?? readStorage();
    },
    set(config) {
      const parsed = scoringCriteriaConfigSchema.safeParse(config);
      if (!parsed.success) return false;
      memoryValue = parsed.data;
      let saved = false;
      try {
        storage.setItem(key, JSON.stringify(parsed.data));
        saved = true;
      } catch (error) {
        console.warn("Could not save scoring criteria; keeping for this session only.", error);
      }
      notify();
      return saved;
    },
    reset() {
      const defaults = defaultScoringConfig();
      memoryValue = defaults;
      let cleared = false;
      try {
        storage.removeItem(key);
        cleared = true;
      } catch (error) {
        console.warn("Could not clear scoring criteria from storage.", error);
      }
      notify();
      return cleared;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify,
  };
}

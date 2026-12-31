/**
 * Used when the browser blocks site storage, where even reading `localStorage` throws. Reads
 * as empty. Saving throws, so that the app says so instead of pretending a lead was kept.
 */
export function blockedStorage(): Storage {
  return {
    length: 0,
    key: () => null,
    getItem: () => null,
    setItem: () => {
      throw new Error("This browser blocks site storage.");
    },
    removeItem: () => {},
    clear: () => {},
  };
}

export function openStorage(open: () => Storage): Storage {
  try {
    const storage = open();
    // Some browsers hand it out and only refuse its use.
    storage.getItem("leadlens");
    return storage;
  } catch (error) {
    console.warn("Site storage is blocked, so nothing can be saved.", error);
    return blockedStorage();
  }
}

/** Use this instead of `window.localStorage`, which can keep the whole app from starting. */
export const browserStorage = openStorage(() => globalThis.localStorage);

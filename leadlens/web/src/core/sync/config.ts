export interface SyncConfig {
  /** Without a slash at the end. */
  apiUrl: string;
  googleClientId: string;
}

interface Settings {
  VITE_SYNC_ENABLED?: string;
  VITE_API_URL?: string;
  VITE_GOOGLE_CLIENT_ID?: string;
}

/** The address of the API, or null if it is missing or not safe to use. */
export function readApiUrl(env: Settings): string | null {
  const url = (env.VITE_API_URL ?? "").trim().replace(/\/+$/, "");
  // Session tokens must not travel unencrypted, except to the developer's own machine.
  const isSafe = /^https:\/\/[^/]/.test(url) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(url);
  return isSafe ? url : null;
}

/** Null, which leaves the app without accounts, unless sync is switched on and fully set up. */
export function readSyncConfig(env: Settings): SyncConfig | null {
  if (env.VITE_SYNC_ENABLED !== "true") return null;
  const apiUrl = readApiUrl(env);
  const googleClientId = (env.VITE_GOOGLE_CLIENT_ID ?? "").trim();
  if (!apiUrl || !googleClientId.endsWith(".apps.googleusercontent.com")) {
    console.error("Sync is off: VITE_API_URL or VITE_GOOGLE_CLIENT_ID is missing or invalid.");
    return null;
  }
  return { apiUrl, googleClientId };
}

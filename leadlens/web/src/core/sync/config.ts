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

/** Null, which leaves the app without accounts, unless sync is switched on and fully set up. */
export function readSyncConfig(env: Settings): SyncConfig | null {
  if (env.VITE_SYNC_ENABLED !== "true") return null;
  const apiUrl = (env.VITE_API_URL ?? "").trim().replace(/\/+$/, "");
  const googleClientId = (env.VITE_GOOGLE_CLIENT_ID ?? "").trim();
  // Session tokens must not travel unencrypted, except to the developer's own machine.
  const isSafeUrl = /^https:\/\/[^/]/.test(apiUrl) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(apiUrl);
  if (!isSafeUrl || !googleClientId.endsWith(".apps.googleusercontent.com")) {
    console.error("Sync is off: VITE_API_URL or VITE_GOOGLE_CLIENT_ID is missing or invalid.");
    return null;
  }
  return { apiUrl, googleClientId };
}

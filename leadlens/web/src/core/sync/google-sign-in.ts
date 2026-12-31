/** The part of Google's sign-in library that is used here. */
export interface GoogleId {
  initialize(options: { client_id: string; callback: (answer: { credential?: string }) => void }): void;
  renderButton(parent: HTMLElement, options: Record<string, string | number>): void;
}

const SCRIPT = "https://accounts.google.com/gsi/client";
const TIMEOUT_MS = 15_000;

let loading: Promise<GoogleId> | null = null;

/** Loads Google's library the first time it is needed. After a failure, call it again. */
export function loadGoogleSignIn(): Promise<GoogleId> {
  loading ??= load().catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

function load(): Promise<GoogleId> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const fail = () => {
      clearTimeout(timer);
      script.remove();
      reject(new Error("Google sign-in did not load."));
    };
    // A blocked or stalled request may never report back.
    const timer = setTimeout(fail, TIMEOUT_MS);
    script.src = SCRIPT;
    script.async = true;
    script.onerror = fail;
    script.onload = () => {
      const { google } = globalThis as { google?: { accounts?: { id?: GoogleId } } };
      if (!google?.accounts?.id) return fail();
      clearTimeout(timer);
      resolve(google.accounts.id);
    };
    document.head.append(script);
  });
}

import { useEffect, useRef, useState } from "react";
import { loadGoogleSignIn } from "../core/sync/google-sign-in";
import { Icon } from "./Icon";

interface GoogleButtonProps {
  clientId: string;
  /** Called with the ID token once the user has chosen an account. */
  onCredential: (credential: string) => void;
}

/** Google's own button, which its rules require. Google is only contacted once this is shown. */
export function GoogleButton({ clientId, onCredential }: GoogleButtonProps) {
  const holder = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(onCredential);
  latest.current = onCredential;

  useEffect(() => {
    let isShown = true;
    setState("loading");
    loadGoogleSignIn()
      .then((google) => {
        if (!isShown || !holder.current) return;
        google.initialize({
          client_id: clientId,
          callback: ({ credential }) => {
            if (isShown && credential) latest.current(credential);
          },
        });
        const isDark = getComputedStyle(document.documentElement).colorScheme !== "light";
        google.renderButton(holder.current, {
          theme: isDark ? "filled_black" : "outline",
          size: "large",
          shape: "pill",
          text: "continue_with",
          // Google allows 200 to 400 pixels.
          width: Math.round(Math.min(400, Math.max(200, holder.current.clientWidth))),
        });
        setState("ready");
      })
      .catch((error: unknown) => {
        console.warn("Google sign-in is unavailable.", error);
        if (isShown) setState("failed");
      });
    return () => {
      isShown = false;
    };
  }, [clientId, attempt]);

  return (
    <div>
      {/* Keeps its place while loading, so nothing jumps. */}
      <div ref={holder} hidden={state === "failed"} className="min-h-11 max-w-[25rem] scheme-light" />
      {state === "loading" && (
        <p role="status" className="sr-only">
          Loading Google sign-in
        </p>
      )}
      {state === "failed" && (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          <p className="flex-1 basis-56 text-[0.875rem] font-semibold text-danger">
            Google sign-in could not be loaded. You may be offline, or a blocker may be stopping it.
          </p>
          <button type="button" className="btn min-h-11 px-4 text-sm" onClick={() => setAttempt(attempt + 1)}>
            <Icon name="rotateCw" className="size-4" strokeWidth={2.2} />
            Try again
          </button>
        </div>
      )}
    </div>
  );
}

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError } from "../../core/sync/api-client";
import type { LoadPhase } from "../../core/team-store";
import { teamErrorText } from "../../core/team-store";
import { Icon, type IconName } from "../Icon";

/** Runs one request at a time and keeps what to tell the user if it fails. */
export function useAction() {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setShownError] = useState("");
  const [needsPlan, setNeedsPlan] = useState(false);
  const running = useRef(false);

  function setError(text: string) {
    setNeedsPlan(false);
    setShownError(text);
  }

  async function run(work: () => Promise<unknown>): Promise<boolean> {
    // A second tap comes before the button is shown as disabled.
    if (running.current) return false;
    running.current = true;
    setIsBusy(true);
    setError("");
    try {
      await work();
      return true;
    } catch (failure) {
      setError(teamErrorText(failure));
      setNeedsPlan(failure instanceof ApiError && failure.code === "plan_required");
      return false;
    } finally {
      running.current = false;
      setIsBusy(false);
    }
  }
  // `needsPlan` is set when the error is that the plan of the user does not include this.
  return { isBusy, error, needsPlan, setError, run };
}

export function ErrorText({ id, children }: { id?: string; children: string }) {
  if (!children) return null;
  return (
    <p id={id} role="alert" className="flex items-start gap-1.5 text-[0.875rem] font-semibold text-danger">
      <Icon name="alertCircle" className="mt-0.5 size-4" strokeWidth={2} />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </p>
  );
}

export function initialsOf(name: string): string {
  const words = name.trim().split(/[\s@.]+/).filter(Boolean);
  return words.slice(0, 2).map((word) => [...word][0]!.toUpperCase()).join("") || "?";
}

export function Avatar({ name, className = "size-11 text-[0.875rem]" }: { name: string; className?: string }) {
  return (
    <span aria-hidden="true" className={`avatar-tile ${className}`}>
      {initialsOf(name)}
    </span>
  );
}

/** Shown above what was loaded earlier, when it could not be loaded again. */
export function StaleNotice({ phase, onRetry }: { phase: LoadPhase; onRetry: () => void }) {
  if (phase !== "offline" && phase !== "failed") return null;
  return (
    <div
      role="status"
      className="fade flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-[22px] border border-warning/40 bg-warning/8 py-2 pr-2 pl-4"
    >
      <p className="flex min-w-0 flex-1 basis-56 items-center gap-2.5 text-[0.875rem] font-semibold text-text">
        <Icon name="wifi" className="size-4.5 text-warning" strokeWidth={2} />
        {phase === "offline" ? "You are offline. This is what was loaded last." : "The server has a problem. This is what was loaded last."}
      </p>
      <button type="button" className="btn btn-quiet px-4 text-sm" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

/** In place of something that was never loaded. */
export function LoadState({ phase, what, onRetry }: { phase: LoadPhase; what: string; onRetry: () => void }) {
  if (phase === "loading" || phase === "ready") {
    return (
      <div role="status" className="space-y-3.5">
        <span className="sr-only">Loading {what}</span>
        {[0, 1, 2].map((row) => (
          <div key={row} className="panel flex animate-pulse items-center gap-3.5" aria-hidden="true">
            <span className="size-12 rounded-[16px] bg-pill" />
            <span className="flex-1 space-y-2.5">
              <span className="block h-3.5 w-2/5 rounded-full bg-pill" />
              <span className="block h-3 w-3/5 rounded-full bg-panel-subtle" />
            </span>
          </div>
        ))}
      </div>
    );
  }
  const isOffline = phase === "offline";
  return (
    <EmptyState
      icon={isOffline ? "wifi" : "alertCircle"}
      title={isOffline ? "You are offline" : "The server has a problem"}
      body={
        isOffline
          ? `Team data is not kept on this device, so ${what} show once you are back online. You can go on scanning.`
          : `Your ${what} could not be loaded. Nothing is lost.`
      }
      isAlert
    >
      <button type="button" className="btn" onClick={onRetry}>
        <Icon name="rotateCw" className="size-4.5" strokeWidth={2} />
        Try again
      </button>
    </EmptyState>
  );
}

interface EmptyStateProps {
  icon: IconName;
  title: string;
  body: string;
  isAlert?: boolean;
  children?: ReactNode;
}

export function EmptyState({ icon, title, body, isAlert = false, children }: EmptyStateProps) {
  return (
    <div role={isAlert ? "alert" : undefined} className="stat-hero flex flex-col items-center px-6 py-12 text-center">
      <span
        className={`flex size-14 items-center justify-center rounded-[20px] ${
          isAlert ? "bg-white/10 text-stat-hero-ink" : "bg-lime-frame text-on-accent"
        }`}
      >
        <Icon name={icon} className="size-7" strokeWidth={2} />
      </span>
      <h2 className="mt-5 text-[1.5rem] wrap-anywhere text-stat-hero-ink">{title}</h2>
      <p className="mt-2 max-w-[24rem] text-[0.9375rem] text-stat-hero-muted">{body}</p>
      {children && <div className="mt-6 flex flex-wrap justify-center gap-2.5">{children}</div>}
    </div>
  );
}

export function CopyButton({ value, label, className = "btn" }: { value: string; label: string; className?: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state !== "copied") return;
    const timer = setTimeout(() => setState("idle"), 1800);
    return () => clearTimeout(timer);
  }, [state]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState("copied");
    } catch {
      setState("failed");
    }
  }

  return (
    <>
      <button type="button" className={className} onClick={copy}>
        <Icon name={state === "copied" ? "check" : "copy"} className="size-4.5" strokeWidth={2} />
        <span aria-live="polite">{state === "copied" ? "Copied" : label}</span>
      </button>
      {state === "failed" && (
        <input
          readOnly
          autoFocus
          aria-label="Copying is blocked here. Select and copy this link."
          className="field basis-full text-[0.8125rem]"
          value={value}
          onFocus={(event) => event.target.select()}
        />
      )}
    </>
  );
}

const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
export const shortDate = (time: string) => dateFormat.format(new Date(time));

export function endsText({ expired, expiresAt }: { expired: boolean; expiresAt: string }): string {
  if (expired) return "Expired";
  const days = Math.ceil((Date.parse(expiresAt) - Date.now()) / 86_400_000);
  return days <= 1 ? "Ends within a day" : `Ends in ${days} days`;
}

import { ApiError, NetworkError } from "./api-client";
import { SyncStopped } from "./sync-engine";

export type SyncPhase = "idle" | "syncing" | "offline" | "server-trouble" | "failed";

/** Collects the changes of a user who is still typing or tapping. */
const EDIT_DELAY_MS = 1_500;
const FIRST_RETRY_MS = 5_000;
const MAX_RETRY_MS = 5 * 60_000;

interface RunnerOptions {
  run: () => Promise<void>;
  onPhase: (phase: SyncPhase) => void;
  /** Keeps two tabs from syncing at the same time. */
  exclusive: (work: () => Promise<void>) => Promise<void>;
  random?: () => number;
}

/** Decides when to sync: soon after a change, one run at a time, and ever later while it fails. */
export class SyncRunner {
  #timer: ReturnType<typeof setTimeout> | undefined;
  #isRunning = false;
  #isWanted = false;
  #failures = 0;

  constructor(private readonly options: RunnerOptions) {}

  /** After an edit. While syncing fails, edits do not make it try more often. */
  soon(): void {
    if (this.#isRunning) this.#isWanted = true;
    else if (this.#failures === 0) this.#schedule(EDIT_DELAY_MS);
  }

  /** When there is reason to think it works now: back online, app opened, or the user asks. */
  now(): void {
    this.#failures = 0;
    if (this.#isRunning) this.#isWanted = true;
    else this.#schedule(0);
  }

  stop(): void {
    clearTimeout(this.#timer);
    this.#isWanted = false;
    this.#failures = 0;
  }

  #schedule(delay: number): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.#run(), delay);
  }

  async #run(): Promise<void> {
    const { run, onPhase, exclusive } = this.options;
    this.#isRunning = true;
    this.#isWanted = false;
    onPhase("syncing");
    let phase: SyncPhase = "idle";
    let retryIn = 0;
    try {
      await exclusive(run);
      this.#failures = 0;
    } catch (error) {
      if (!(error instanceof SyncStopped)) {
        phase = phaseOf(error);
        console.warn("Sync failed and will be tried again.", error);
        retryIn = this.#retryDelay(error);
      }
    }
    this.#isRunning = false;
    onPhase(phase);
    // Checked last, because `now` may have been called meanwhile.
    if (this.#isWanted && this.#failures === 0) this.#schedule(EDIT_DELAY_MS);
    else if (retryIn > 0) this.#schedule(retryIn);
  }

  #retryDelay(error: unknown): number {
    this.#failures++;
    const longest = Math.min(FIRST_RETRY_MS * 2 ** (this.#failures - 1), MAX_RETRY_MS);
    // Spread out, so that devices do not all come back at the same moment after an outage.
    const spread = longest * (0.5 + (this.options.random ?? Math.random)() / 2);
    return Math.max(spread, error instanceof ApiError ? error.retryAfterMs : 0);
  }
}

function phaseOf(error: unknown): SyncPhase {
  if (error instanceof NetworkError) return "offline";
  return error instanceof ApiError ? "server-trouble" : "failed";
}

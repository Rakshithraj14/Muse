import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, NetworkError } from "./api-client";
import { SyncStopped } from "./sync-engine";
import { SyncRunner } from "./sync-runner";

function setUp() {
  const run = vi.fn(async () => {});
  const phases: string[] = [];
  const runner = new SyncRunner({
    run,
    exclusive: (work) => work(),
    onPhase: (phase) => phases.push(phase),
    random: () => 1,
  });
  return { run, phases, runner };
}
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("SyncRunner", () => {
  it("syncs once for several edits in a row", async () => {
    const { run, runner, phases } = setUp();
    for (let i = 0; i < 5; i++) {
      runner.soon();
      await wait(500);
    }
    expect(run).not.toHaveBeenCalled();
    await wait(1500);
    expect(run).toHaveBeenCalledTimes(1);
    expect(phases).toEqual(["syncing", "idle"]);
  });

  it("runs once more, not at the same time, for an edit during a run", async () => {
    const { run, runner } = setUp();
    let finish = () => {};
    run.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    runner.now();
    await wait(0);
    runner.soon();
    runner.now();
    await wait(10_000);
    expect(run).toHaveBeenCalledTimes(1);
    finish();
    await wait(1500);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("waits longer after each failure, and edits do not shorten that", async () => {
    const { run, runner, phases } = setUp();
    run.mockRejectedValue(new NetworkError());
    runner.now();
    await wait(0);
    for (const [seconds, calls] of [[5, 2], [10, 3], [20, 4]] as const) {
      runner.soon();
      await wait(seconds * 1000 - 1);
      expect(run).toHaveBeenCalledTimes(calls - 1);
      await wait(1);
      expect(run).toHaveBeenCalledTimes(calls);
    }
    expect(phases.at(-1)).toBe("offline");
    // Never more than five minutes, however long it lasts.
    await wait(60 * 60_000);
    const before = run.mock.calls.length;
    await wait(5 * 60_000);
    expect(run.mock.calls.length).toBeGreaterThan(before);
  });

  it("tries at once when back online, and then reacts to edits as before", async () => {
    const { run, runner, phases } = setUp();
    run.mockRejectedValueOnce(new NetworkError());
    runner.now();
    await wait(0);
    runner.now();
    await wait(0);
    expect(run).toHaveBeenCalledTimes(2);
    expect(phases.at(-1)).toBe("idle");
    runner.soon();
    await wait(1500);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("waits as long as the API asks for", async () => {
    const { run, runner, phases } = setUp();
    run.mockRejectedValueOnce(new ApiError(503, "busy", "", null, 60_000));
    runner.now();
    await wait(59_999);
    expect(run).toHaveBeenCalledTimes(1);
    expect(phases.at(-1)).toBe("server-trouble");
    await wait(1);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("does not try again after signing out", async () => {
    const { run, runner, phases } = setUp();
    run.mockRejectedValueOnce(new SyncStopped());
    runner.now();
    await wait(60 * 60_000);
    expect(run).toHaveBeenCalledTimes(1);
    expect(phases.at(-1)).toBe("idle");

    run.mockRejectedValueOnce(new NetworkError());
    runner.now();
    await wait(0);
    runner.stop();
    await wait(60 * 60_000);
    expect(run).toHaveBeenCalledTimes(2);
  });
});

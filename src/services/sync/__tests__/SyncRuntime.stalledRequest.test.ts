import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SYNC_ANSWER_MS } from "../SyncFetch";
import { setDesktopSyncConfiguration } from "../SyncLocalState";
import { syncRuntime } from "../SyncRuntime";
import { syncConfiguration } from "./fakeCommunity";

type Internals = { syncNow(automatic?: boolean): Promise<void>; getStatus(): string; realtimeWanted: boolean; automaticRetryNotBefore: number; stop(): void };
const runtime = syncRuntime as unknown as Internals;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  runtime.realtimeWanted = false;
  setDesktopSyncConfiguration(syncConfiguration("stalled-device"));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => { runtime.stop(); vi.useRealTimers(); vi.restoreAllMocks(); localStorage.clear(); });

// Issue #3981: a request Community never answered held that sync, and every later one, for good.
it("ends a sync Community never answers, so the next one can run", async () => {
  const request = vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
  }));
  const first = vi.fn();
  void runtime.syncNow().then(first);
  void runtime.syncNow();
  await vi.advanceTimersByTimeAsync(SYNC_ANSWER_MS - 1_000);
  expect(request).toHaveBeenCalledTimes(1);
  expect(first).not.toHaveBeenCalled();
  expect(runtime.getStatus()).toBe("syncing");

  await vi.advanceTimersByTimeAsync(2_000);
  expect(first).toHaveBeenCalled();
  // Reported like any failed sync, with the usual pause before trying again by itself.
  expect(runtime.getStatus()).toBe("error");
  expect(runtime.automaticRetryNotBefore).toBeGreaterThan(Date.now());

  void runtime.syncNow();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(request).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(SYNC_ANSWER_MS);
});

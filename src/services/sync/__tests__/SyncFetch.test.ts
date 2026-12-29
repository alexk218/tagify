import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIBRARY_ANSWER_MS, SYNC_ANSWER_MS, SYNC_STALL_MS, syncFetch, SyncTimeoutError } from "../SyncFetch";

const PUSH = "https://community.test/api/v2/sync/push";
const settled = (promise: Promise<unknown>) => {
  const done = vi.fn();
  promise.then(done, done);
  return done;
};
/** Answers after `ms`, unless the request is aborted first. */
const answersAfter = (ms: number) => vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => resolve(new Response('{"ok":true}')), ms);
  init?.signal?.addEventListener("abort", () => { clearTimeout(timer); reject(new DOMException("Aborted", "AbortError")); });
}));
/** An answer whose parts arrive `gap` apart; never ends when `open`. */
const partsEvery = (gap: number, parts: string[], { open = false, status = 200 } = {}) => vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
  let index = 0;
  return new Response(new ReadableStream<Uint8Array>({
    pull: (stream) => new Promise((resolve) => {
      if (index === parts.length) { if (!open) { stream.close(); resolve(); } return; }
      setTimeout(() => { stream.enqueue(new TextEncoder().encode(parts[index++])); resolve(); }, gap);
    }),
  }), { status });
});

describe("syncFetch", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it("waits as long as Community's own limit, then ends and cancels the request", async () => {
    const request = answersAfter(10 * 60_000);
    const answer = syncFetch(PUSH, { method: "POST", body: "{}" });
    const done = settled(answer);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(SYNC_ANSWER_MS - 120_000 + 1_000);
    await expect(answer).rejects.toBeInstanceOf(SyncTimeoutError);
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it("ends even when the browser ignores the cancelled request", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => undefined));
    const done = settled(syncFetch(PUSH));
    await vi.advanceTimersByTimeAsync(SYNC_ANSWER_MS);
    expect(done).toHaveBeenCalledWith(expect.any(SyncTimeoutError));
  });

  it("doesn't cut off the largest upload (4 MB) on a 0.13 Mbit/s connection with a slow answer", async () => {
    answersAfter(4_000_000 / 16_000 * 1_000 + 120_000);
    const answer = syncFetch(PUSH, { method: "PUT", body: new Uint8Array(4_000_000) });
    await vi.runAllTimersAsync();
    expect(await (await answer).json()).toEqual({ ok: true });
  });

  it("gives text outside plain English the upload time its bytes need", async () => {
    const notes = JSON.stringify("あ".repeat(250_000));
    answersAfter(new TextEncoder().encode(notes).byteLength / 16_000 * 1_000 + 120_000);
    const answer = syncFetch(PUSH, { method: "PUT", body: notes });
    await vi.runAllTimersAsync();
    expect(await (await answer).json()).toEqual({ ok: true });
  });

  it.each(["replace", "merge"])("gives a whole-library %s the 300 seconds Community allows it", async (route) => {
    answersAfter(300_000);
    const answer = syncFetch(`https://community.test/api/v2/sync/${route}`, { method: "POST", body: "{}" });
    await vi.runAllTimersAsync();
    expect((await answer).ok).toBe(true);
    expect(LIBRARY_ANSWER_MS).toBeGreaterThan(300_000);
  });

  it("lets a slow download take any time while it keeps coming", async () => {
    partsEvery(SYNC_STALL_MS - 5_000, ['{"a":', '"1234', '5678', '90"', "}"]);
    const answer = syncFetch(PUSH);
    await vi.runAllTimersAsync();
    expect(await (await answer).json()).toEqual({ a: "1234567890" });
  });

  it("fails an answer that stops part-way instead of returning it as empty", async () => {
    partsEvery(10, ['{"accepted":'], { open: true });
    const done = settled(syncFetch(PUSH));
    await vi.advanceTimersByTimeAsync(SYNC_STALL_MS + 1_000);
    expect(done).toHaveBeenCalledWith(expect.any(SyncTimeoutError));
  });

  it("keeps a refusal's status when its details stop part-way", async () => {
    partsEvery(10, ["{"], { open: true, status: 503 });
    const answer = syncFetch(PUSH);
    await vi.advanceTimersByTimeAsync(SYNC_STALL_MS + 1_000);
    expect((await answer).status).toBe(503);
  });

  it("keeps the status and headers, and answers without a body", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("{}", { status: 429, headers: { "retry-after": "30" } })).mockResolvedValueOnce(new Response(null, { status: 304 }));
    const refused = await syncFetch(PUSH);
    expect([refused.status, refused.headers.get("retry-after")]).toEqual([429, "30"]);
    expect((await syncFetch(PUSH)).status).toBe(304);
    expect(vi.getTimerCount()).toBe(0);
  });
});

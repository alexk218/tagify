import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TaggedByOthersMatch, TaggedByOthersOutcome, TaggedByOthersProgress } from "../taggedByOthersScan";
import type { SavedCheck, TaggedByOthersStore } from "../taggedByOthersStore";
import { forgetTaggedByOthers, useTaggedByOthers, type TaggedByOthersCheck } from "../useTaggedByOthers";

vi.mock("@/features/product-analytics/productAnalytics", async (original) => ({ ...(await original<typeof import("@/features/product-analytics/productAnalytics")>()), recordProductInteraction: vi.fn() }));

// A check of a big library answers 500 songs at a time. Every answer shows at once, as before;
// saving the whole check so far after every answer rewrote up to 50,000 song ids each time, so a
// running check is now saved at most every two seconds, and the finished one at once. Spotify
// closing part way through continues from the last save: up to about two seconds earlier.

const BATCH = 500;
const BATCHES = 100;
const BATCH_EVERY_MS = 200;
const EMPTY: TaggedByOthersOutcome = {
  scope: "liked", checked: 0, matches: [], stopped: null, playlistsRead: 0, playlists: null, skippedPlaylists: 0, capped: false,
  songIds: [], playlistIds: [], playlistsLeft: null,
};
const match = (index: number): TaggedByOthersMatch => ({
  track: { uri: `spotify:track:${index}`, name: `Song ${index}`, artists: [{ name: `Artist ${index}` }], album: { name: "Album" }, duration_ms: 1 },
  tags: [{ label: "Chill", paths: ["Mood / Chill"], people: 2 }], people: 2, peopleCapped: false, sample: ["ana"], position: index,
});
const songIds = (count: number) => Array.from({ length: count }, (_, index) => String(index).padStart(22, "0"));
const progressAfter = (batch: number): TaggedByOthersProgress => ({
  ...EMPTY, checked: batch * BATCH, songIds: songIds(batch * BATCH), matches: Array.from({ length: batch }, (_, index) => match(index)),
});

function recordingStore() {
  const saves: SavedCheck[] = [];
  let bytes = 0;
  const store: TaggedByOthersStore = {
    load: vi.fn(async () => null),
    save: vi.fn(async (check: SavedCheck) => { saves.push(check); bytes += JSON.stringify(check).length; }),
    clear: vi.fn(async () => {}),
  };
  return { store, saves, bytes: () => bytes };
}

function heldCheck() {
  const held: { onProgress?: (progress: TaggedByOthersProgress) => void; finish?: (outcome: TaggedByOthersOutcome) => void } = {};
  const check = vi.fn<Parameters<TaggedByOthersCheck>, ReturnType<TaggedByOthersCheck>>(({ onProgress }) => {
    held.onProgress = onProgress;
    return new Promise((resolve) => { held.finish = resolve; });
  });
  return { check, held };
}

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

async function startChecking() {
  const kept = recordingStore();
  const { check, held } = heldCheck();
  // The same dependencies on every render, as the Community page passes them.
  const dependencies = { check, store: kept.store, allowance: () => ({ take: () => true }) };
  const hook = renderHook(() => useTaggedByOthers("account-a", dependencies));
  await flush();
  expect(check).toHaveBeenCalledTimes(1);
  return { ...kept, held, hook };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});
afterEach(() => {
  forgetTaggedByOthers();
  vi.useRealTimers();
});

it("shows every answer at once, saves the running check at most every two seconds, and the finished one at once", async () => {
  const { held, hook, saves, bytes } = await startChecking();
  for (let batch = 1; batch <= BATCHES; batch++) {
    act(() => held.onProgress!(progressAfter(batch)));
    // Shown as soon as Community answers, as before.
    expect(hook.result.current.view).toMatchObject({ phase: "checking", checked: batch * BATCH });
    await wait(BATCH_EVERY_MS);
  }
  const whileRunning = saves.length;
  if (process.env.TAGIFY_PERF) console.log("saves while checking 50,000 songs", JSON.stringify({ saves: whileRunning, megabytes: +(bytes() / 1e6).toFixed(1) }));
  // 20 seconds of answers: the first at once, then one every two seconds.
  expect(whileRunning).toBeLessThanOrEqual(1 + (BATCHES * BATCH_EVERY_MS) / 2_000);
  expect(saves.every((check) => check.inProgress)).toBe(true);
  // What is saved is never more than two seconds behind.
  await wait(2_000);
  expect(saves.at(-1)?.outcome.checked).toBe(BATCHES * BATCH);

  act(() => held.onProgress!(progressAfter(BATCHES + 1)));
  held.finish!({ ...progressAfter(BATCHES + 2), stopped: null, skippedPlaylists: 0, capped: false, playlistsLeft: null });
  await flush();
  expect(saves.at(-1)).toMatchObject({ outcome: { checked: (BATCHES + 2) * BATCH, stopped: null } });
  expect(saves.at(-1)?.inProgress).toBeUndefined();
  expect(hook.result.current.view).toMatchObject({ phase: "done", checked: (BATCHES + 2) * BATCH });
  await wait(10_000);
  expect(saves.at(-1)?.inProgress).toBeUndefined();
});

it("saves at once when Community is left, and the check carries on saving", async () => {
  const { held, hook, saves } = await startChecking();
  act(() => held.onProgress!(progressAfter(1)));
  await flush();
  act(() => held.onProgress!(progressAfter(2)));
  await flush();
  expect(saves.at(-1)?.outcome.checked).toBe(BATCH);

  hook.unmount();
  await flush();
  expect(saves.at(-1)?.outcome.checked).toBe(2 * BATCH);

  act(() => held.onProgress!(progressAfter(3)));
  await wait(2_000);
  expect(saves.at(-1)?.outcome.checked).toBe(3 * BATCH);
});

it("saves nothing more once the check is stopped, as before", async () => {
  const { held, saves, store } = await startChecking();
  act(() => held.onProgress!(progressAfter(1)));
  await flush();
  act(() => held.onProgress!(progressAfter(2)));
  // Disconnecting from Community stops the check and clears what was saved.
  forgetTaggedByOthers();
  await store.clear();
  await wait(10_000);
  expect(saves.map((check) => check.outcome.checked)).toEqual([BATCH]);
});

it("saves a Liked Songs check Community couldn't finish at once, to continue next time", async () => {
  const { held, saves } = await startChecking();
  act(() => held.onProgress!(progressAfter(1)));
  await flush();
  act(() => held.onProgress!(progressAfter(2)));
  held.finish!({ ...progressAfter(2), stopped: "unreachable", skippedPlaylists: 0, capped: false, playlistsLeft: null });
  await flush();
  expect(saves.at(-1)).toMatchObject({ inProgress: true, outcome: { checked: 2 * BATCH, stopped: "unreachable" } });
});

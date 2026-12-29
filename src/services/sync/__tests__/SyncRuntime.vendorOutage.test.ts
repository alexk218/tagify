import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import type { TrackData } from "@/types/tagData";
import { FakeCommunity, FakeDevice, resetDevices, runtime, useDevice } from "./fakeCommunity";

const SONG = "4uLU6hMCjMI75M1A2tKUQC";
const SONG_URI = `spotify:track:${SONG}`;
const track = (values: Partial<TrackData> = {}): TrackData => ({ rating: 0, energy: 0, bpm: null, camelotKey: null, tagIds: [], dateModified: 1_000, ...values });

let community: FakeCommunity;
let liveRealtime = false;

async function sync(device: FakeDevice): Promise<void> {
  await useDevice(device);
  // While it was switched away, Realtime would have announced the other devices' changes.
  if (liveRealtime) runtime.announcedHead = Math.max(runtime.announcedHead, community.headCursor);
  await runtime.settleLocalAndPublicSync(device.configuration);
}

async function edit(uri: string, change: (current: TrackData) => TrackData): Promise<void> {
  const current = (await indexedDBStorage.getTrack(uri)) ?? track();
  expect(await indexedDBStorage.saveTrack(uri, change(current))).toBe(true);
}

describe.each([
  { protocol: "pull, push, pull", capabilities: null },
  // The push brings back later changes, and Realtime lets a current device skip its catch-up pull.
  { protocol: "push returning later changes", capabilities: { pushReturnsLaterBatches: true } },
])("vendor outage: edits survive ($protocol)", ({ capabilities }) => {
  beforeEach(() => {
    community = new FakeCommunity();
    vi.spyOn(globalThis, "fetch").mockImplementation(community.fetch);
    runtime.supportsV2 = false;
    runtime.capabilities = capabilities;
    // The shared runtime throttles repairs; each case starts like a fresh install.
    (runtime as unknown as { lastShadowRepairAt: number }).lastShadowRepairAt = -Infinity;
    liveRealtime = capabilities !== null;
    if (liveRealtime) {
      runtime.channel = {};
      runtime.realtimeSubscribedAt = 1;
      community.onForeignCommit = (headCursor) => { runtime.announcedHead = Math.max(runtime.announcedHead, headCursor); };
    }
  });

  afterEach(() => {
    indexedDBStorage.resetConnection();
    resetDevices();
    runtime.supportsV2 = false;
    runtime.backupHealth = null;
    localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** Saves an edit while Community misbehaves, then syncs once it's back. Returns how often Community saved it. */
  const outage = async (answer: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) => {
    const device = new FakeDevice("outage");
    await useDevice(device);
    await edit(SONG_URI, () => track({ tagIds: ["tag_house"] }));
    await sync(device);
    await edit(SONG_URI, (current) => ({ ...current, tagIds: [...current.tagIds, "tag_deep"] }));
    vi.spyOn(globalThis, "fetch").mockImplementation(((input: RequestInfo | URL, init?: RequestInit) => answer(input, init)) as typeof fetch);
    let failure: unknown = null;
    await sync(device).catch((error) => { failure = error; });
    expect(failure).not.toBeNull();
    // The sync reports a failure and the edit is still on this device.
    expect((await indexedDBStorage.getTrack(SONG_URI))?.tagIds).toEqual(["tag_house", "tag_deep"]);
    vi.spyOn(globalThis, "fetch").mockImplementation(community.fetch);
    await sync(device);
    expect([...community.tags(SONG)].sort()).toEqual(["tag_deep", "tag_house"]);
    expect((await indexedDBStorage.getTrack(SONG_URI))?.tagIds).toEqual(["tag_house", "tag_deep"]);
    return community.batches.flatMap((batch) => batch.operations).filter((o) => JSON.stringify(o).includes("tag_deep")).length;
  };
  const reply = (status: number) => async () => new Response(JSON.stringify({ error: "unavailable" }), { status, headers: { "content-type": "application/json", "retry-after": "30" } });

  it.each([429, 500, 503, 504])("Community answers %i", async (status) => {
    expect(await outage(reply(status))).toBe(1);
  });
  it("Community unreachable", async () => {
    expect(await outage(async () => { throw new TypeError("Failed to fetch"); })).toBe(1);
  });
  it("Community saves the edit, then the answer is lost", async () => {
    expect(await outage(async (input, init) => {
      const response = await community.fetch(input as never, init as never);
      if ((init?.method ?? "GET") === "POST") throw new TypeError("Failed to fetch");
      return response;
    })).toBe(1);
  });
});

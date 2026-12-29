import { act, renderHook } from "@testing-library/react";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LibrarySnapshotV2 } from "@tagify/sync-contracts";
import { defaultTagData } from "@/constants/defaultTagData";
import { saveTrackEdits } from "@/extensions/extensionEdits";
import { nearRecordingCandidates } from "@/features/recording-reuse/services/automaticRecordingReuse";
import { migrationOrchestrator } from "@/services/MigrationOrchestrator";
import { spotifyApiService } from "@/services/SpotifyApiService";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { storageService } from "@/services/storage/StorageService";
import { createEntityReplaceIntent, normalizeSyncRating, setDesktopSyncConfiguration, setLocalPersistencePaused, type DesktopSyncConfiguration } from "@/services/sync/SyncLocalState";
import { buildLocalSnapshot, syncRuntime, type SyncStatus } from "@/services/sync/SyncRuntime";
import { trackEditHistory } from "@/services/TrackEditHistory";
import type { TagDataStructure, TrackData } from "@/types/tagData";
import { useTagDataTrackActions } from "../../hooks/useTagDataTrackActions";
import { persistTagDataDiff } from "../tagData.persistence";

/**
 * What is left in the saved library when the last rating of a song is cleared, through the real
 * save path of each place that can clear it. Linked songs are where they differ. Tests marked
 * "existing behaviour, not endorsed" record that; they don't say which answer is right.
 */
const SONG_ID = "0InventedSong000000001", COPY_ID = "0InventedSong000000002";
const SONG = `spotify:track:${SONG_ID}`, COPY = `spotify:track:${COPY_ID}`;
const LIBRARY_ID = "123e4567-e89b-42d3-a456-426614174099";
const identity = { isrc: "QZINV2400001", artistIds: ["a".repeat(22)], durationMs: 200_000, name: "Velvet Harbor" };
const RATED: TrackData = { name: "Velvet Harbor", artists: "Paper Lanterns", rating: 3, energy: 0, bpm: 120, camelotKey: "8A", tagIds: [], dateCreated: 1_000, dateModified: 2_000 };
const LINKED: TrackData = { ...RATED, recordingIdentity: identity, recordingGroupId: "invented-group", recordingCopySource: "linked" };
const CONFIRMED: TrackData = { ...LINKED, recordingGroupConfirmed: true };
const KEPT_APART: TrackData = { ...RATED, recordingReuseDisabled: true };

let accounts = 0;
let configuration: DesktopSyncConfiguration;
type PrivateRuntime = { setStatus(status: SyncStatus): void; pull(configuration: DesktopSyncConfiguration): Promise<boolean> };
const runtime = syncRuntime as unknown as PrivateRuntime;

beforeEach(async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  localStorage.setItem("tagify:idb-migration-status", JSON.stringify({ status: "completed" }));
  // A computer Tagify has started on before.
  localStorage.setItem("tagify:migrations", JSON.stringify({ version: "3.4.0", migrations: {
    cleanupEmptyTracks: true, cleanupInlineEditorEmptyTracks: true, addTrackMetadata: true, removeTrackInfoCache: true, storageToIndexedDB: true,
  } }));
  configuration = {
    accountId: `annotation-rules-${++accounts}`, libraryId: LIBRARY_ID, deviceId: "invented-device",
    apiBaseUrl: "https://community.example", supabaseUrl: "https://supabase.example",
    supabasePublishableKey: "key", accessToken: "token", refreshToken: "refresh", expiresAt: Date.now() + 60_000,
  };
  setDesktopSyncConfiguration(configuration);
  expect(await storageService.switchAccountDatabase()).toBe(true);
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => json({}));
  // Nothing here is about Spotify's BPM and key, which the page looks up for a song it adds.
  vi.spyOn(spotifyApiService, "fetchAudioFeatures").mockResolvedValue({ bpm: null, camelotKey: null } as never);
});
afterEach(() => {
  trackEditHistory.clear();
  setLocalPersistencePaused(false);
  runtime.setStatus("unlinked");
  indexedDBStorage.resetConnection();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
/** Saves songs as already backed up, so nothing waits to be sent when another device's change arrives. */
async function open(tracks: TagDataStructure["tracks"]): Promise<void> {
  expect(await indexedDBStorage.saveTaxonomy(defaultTagData.taxonomy, { captureSync: false })).toBe(true);
  for (const [uri, track] of Object.entries(tracks)) expect(await indexedDBStorage.saveTrack(uri, track, { captureSync: false })).toBe(true);
}
const savedTracks = async () => (await indexedDBStorage.loadAllStrict()).tracks;

async function onTagifyPage(edit: (actions: ReturnType<typeof useTagDataTrackActions>) => Promise<void>): Promise<void> {
  const before = await indexedDBStorage.loadAllStrict();
  const latestTagDataRef = { current: before };
  const { result, unmount } = renderHook(() => useTagDataTrackActions({
    tagData: before, latestTagDataRef, setTagData: vi.fn(), emitUserTrackAddedEvent: vi.fn(), onSyncTrack: undefined, onSyncMultipleTracks: undefined,
  }));
  await act(async () => { await edit(result.current); });
  expect(await persistTagDataDiff(before, latestTagDataRef.current)).toBeTruthy();
  unmount();
}
async function pull(page: unknown, snapshot?: LibrarySnapshotV2): Promise<void> {
  vi.mocked(globalThis.fetch).mockImplementation(async (input) =>
    json(String(input).includes("/sync/pull") ? page : String(input).includes("/sync/snapshot") ? { snapshot } : {}));
  await runtime.pull(configuration);
}
const patchBatch = (fields: Record<string, unknown>) => ({
  batches: [{ cursor: 1, batchId: "invented-batch", committedAt: new Date().toISOString(), operations: [{
    type: "annotation.patch", operationId: crypto.randomUUID(), origin: "web",
    entity: { provider: "spotify", kind: "track", providerId: SONG_ID }, fields, expectedRevisions: { rating: 1 },
  }] }], headCursor: 1, conflicts: [],
});

const RATE: Record<string, (rating: number) => Promise<unknown>> = {
  "the Tagify page": (rating) => onTagifyPage((actions) => actions.setRating(SONG, rating)),
  "a bulk edit": (rating) => indexedDBStorage.applyBulkTagUpdates([{ trackUri: SONG, toAdd: [], toRemove: [], newRating: rating }]),
  "Spotify's views": (rating) => saveTrackEdits([SONG], { rating }),
  "another device": (rating) => pull(patchBatch({ rating: normalizeSyncRating(rating) })),
};
const PLACES = Object.keys(RATE);

describe.each(PLACES)("clearing the last rating from %s", (place) => {
  it("removes a song that isn't linked", async () => {
    await open({ [SONG]: RATED });
    await RATE[place](0);
    expect(await savedTracks()).toEqual({});
  });

  it("keeps both copies of a confirmed link, blank", async () => {
    await open({ [SONG]: CONFIRMED, [COPY]: CONFIRMED });
    await RATE[place](0);
    const tracks = await savedTracks();
    expect(Object.keys(tracks)).toEqual([SONG, COPY]);
    expect(Object.values(tracks)).toMatchObject([{ rating: 0, recordingGroupId: "invented-group" }, { rating: 0, recordingGroupId: "invented-group" }]);
  });

  it("keeps a song that is kept apart from its other releases, blank", async () => {
    await open({ [SONG]: KEPT_APART });
    await RATE[place](0);
    expect(await savedTracks()).toMatchObject({ [SONG]: { rating: 0, recordingReuseDisabled: true } });
  });
});

describe("clearing the last rating of songs Tagify linked on its own", () => {
  it.each(PLACES)("removes both copies when cleared from %s", async (place) => {
    await open({ [SONG]: LINKED, [COPY]: LINKED });
    await RATE[place](0);
    expect(await savedTracks()).toEqual({});
  });
});

describe("blank songs already saved", () => {
  const blank = (song: TrackData): TrackData => ({ ...song, rating: 0 });

  it("Tagify's start removes blank songs and songs it linked on its own, and keeps a song kept apart", async () => {
    const autoLinked = `spotify:track:0InventedSong000000003`;
    // Saved as a whole library: an edit would have removed the linked song already.
    await indexedDBStorage.saveAll({ ...defaultTagData, tracks: { [SONG]: blank(RATED), [COPY]: blank(KEPT_APART), [autoLinked]: blank(LINKED) } });
    expect(Object.keys(await savedTracks())).toEqual([SONG, COPY, autoLinked]);
    expect(Object.keys((await migrationOrchestrator.initialize()).data.tracks)).toEqual([COPY]);
    expect(Object.keys(await savedTracks())).toEqual([COPY]);
  });

  it("a fresh copy from Community drops confirmed links and songs kept apart, which edits and Tagify's start keep (existing behaviour, not endorsed)", async () => {
    const third = `spotify:track:0InventedSong000000003`, rated = `spotify:track:0InventedSong000000004`;
    await open({ [SONG]: blank(CONFIRMED), [COPY]: blank(CONFIRMED), [third]: blank(KEPT_APART), [rated]: RATED });
    expect((await migrationOrchestrator.initialize()).success).toBe(true);
    expect(Object.keys(await savedTracks())).toEqual([SONG, COPY, third, rated]);

    // A BPM the person typed is all this one has; Community keeps such songs.
    const typed = `spotify:track:0InventedSong000000005`;
    await indexedDBStorage.saveTrack(typed, { ...blank(RATED), bpm: 96, memberAudio: { bpm: 96 } }, { captureSync: false });
    // Community's copy lists the blank songs too, so only the "is empty" check decides.
    const copy = await buildLocalSnapshot(LIBRARY_ID, await indexedDBStorage.loadAllStrict(), new Date(), { includeEmptyAnnotations: true });
    expect(copy.annotations).toHaveLength(5);
    await pull({ snapshotRequired: true, batches: [], headCursor: 900, conflicts: [] },
      { ...copy, protocolVersion: 2, headCursor: 900, taxonomy: [], colors: [], collections: [], appState: [] } as unknown as LibrarySnapshotV2);

    expect(Object.keys(await savedTracks())).toEqual([rated]);
  });

  it("a removal saved by the page keeps a song kept apart elsewhere meanwhile, blank", async () => {
    await open({ [SONG]: RATED });
    const page = await indexedDBStorage.loadAllStrict();
    await indexedDBStorage.patchTracks({ [SONG]: (current) => ({ ...current!, recordingReuseDisabled: true }) });
    await persistTagDataDiff(page, { ...page, tracks: {} });
    expect(await savedTracks()).toMatchObject({ [SONG]: { rating: 0, recordingReuseDisabled: true } });
  });
});

describe("which copy of a linked song the person rated", () => {
  it("is noted from the Tagify page, bulk edits and Spotify's views, but not from another device", async () => {
    const noted: Record<string, unknown> = {};
    for (const place of PLACES) {
      indexedDBStorage.resetConnection();
      vi.stubGlobal("indexedDB", new IDBFactory());
      await open({ [SONG]: LINKED, [COPY]: LINKED });
      await RATE[place](5);
      const tracks = await savedTracks();
      expect([tracks[SONG].rating, tracks[COPY].rating]).toEqual([5, 5]);
      noted[place] = [tracks[SONG].recordingCopySource, tracks[COPY].recordingCopySource];
    }
    expect(noted).toEqual({
      "the Tagify page": ["tagged", "linked"], "a bulk edit": ["tagged", "linked"],
      "Spotify's views": ["tagged", "linked"], "another device": ["linked", "linked"],
    });
  });
});

describe("the person's answer that two songs are different", () => {
  /** The saved songs Tagify would compare with the second song when it is opened. */
  const compared = async () => nearRecordingCandidates({ uri: COPY, name: RATED.name! }, await savedTracks()).map(([uri]) => uri);

  it("lasts while one of them stays saved, and is forgotten once both were cleared (existing behaviour, not endorsed)", async () => {
    await open({ [SONG]: RATED, [COPY]: RATED });
    expect(await compared()).toEqual([SONG]);
    await indexedDBStorage.rememberNotSameRecording([SONG, COPY]);
    expect(await compared()).toEqual([]);

    await onTagifyPage((actions) => actions.setRating(SONG, 0));
    await onTagifyPage((actions) => actions.setRating(SONG, 3, { name: RATED.name!, artists: RATED.artists! }));
    expect(await compared()).toEqual([]);

    await onTagifyPage((actions) => actions.setRating(SONG, 0));
    await onTagifyPage((actions) => actions.setRating(COPY, 0));
    await onTagifyPage((actions) => actions.setRating(SONG, 3, { name: RATED.name!, artists: RATED.artists! }));
    expect(await compared()).toEqual([SONG]);
  });
});

describe("undoing a BPM change on the Tagify page", () => {
  it("brings back the BPM the person typed first, and tells Community that one", async () => {
    await open({ [SONG]: RATED });
    await onTagifyPage((actions) => actions.setBpm(SONG, 96));
    const typed = (await savedTracks())[SONG];
    trackEditHistory.select("single", [SONG]);
    await onTagifyPage((actions) => actions.setBpm(SONG, 140));
    const changed = (await savedTracks())[SONG];
    expect([typed, changed]).toMatchObject([{ bpm: 96, memberAudio: { bpm: 96 } }, { bpm: 140, memberAudio: { bpm: 140 } }]);

    const session = trackEditHistory.getSnapshot();
    await indexedDBStorage.restoreTrackEdit(session.undo.at(-1)!, "undo", session.session!.account, () => true);

    const undone = (await savedTracks())[SONG];
    expect(undone.bpm).toBe(96);
    expect(undone.memberAudio).toEqual({ bpm: 96 });
    expect(createEntityReplaceIntent(SONG, "track", typed)!.desired.bpm).toBe(96);
    expect(createEntityReplaceIntent(SONG, "track", undone, "undo", changed)).toMatchObject({ base: { bpm: 140 }, desired: { bpm: 96 } });
  });
});

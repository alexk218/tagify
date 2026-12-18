import { IDBFactory } from "fake-indexeddb";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultTagData } from "@/constants/defaultTagData";
import type { TagDataStructure } from "@/types/tagData";
import { useTagDataTrackActions } from "../useTagDataTrackActions";

beforeEach(async () => { vi.stubGlobal("indexedDB", new IDBFactory()); await indexedDBStorage.init(); });
afterEach(() => { indexedDBStorage.resetConnection(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it("sends the latest single-song values to Smart Playlists after an immediate undo and ignores another account", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const uri = `spotify:track:${"a".repeat(22)}`;
  const original = { name: "Song", artists: "Artist", rating: 1, energy: 0, bpm: null, tagIds: [], dateModified: 20 };
  const latestTagDataRef = { current: { ...defaultTagData, tracks: { [uri]: original } } as TagDataStructure };
  const sync = vi.fn();
  const { result } = renderHook(() => useTagDataTrackActions({ tagData: latestTagDataRef.current, latestTagDataRef, setTagData: vi.fn(), emitUserTrackAddedEvent: vi.fn(), onSyncTrack: sync, onSyncMultipleTracks: undefined }));
  await act(async () => { await result.current.setRating(uri, 4); });
  latestTagDataRef.current = { ...latestTagDataRef.current, tracks: { [uri]: original } };
  await vi.advanceTimersByTimeAsync(1000);
  expect(sync).toHaveBeenCalledWith(uri, original);
  sync.mockClear();
  await act(async () => { await result.current.setRating(uri, 4); });
  localStorage.setItem("tagify:sync:account-id", "another-account");
  await vi.advanceTimersByTimeAsync(1000);
  expect(sync).not.toHaveBeenCalled();
});

it("fills a song's missing BPM and key from Track Details without moving it in Last Updated or adding an Undo step", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const { trackEditHistory } = await import("@/services/TrackEditHistory");
  trackEditHistory.clear();
  const uri = `spotify:track:${"b".repeat(22)}`;
  const original = { name: "Song", artists: "Artist", rating: 0, energy: 3, bpm: null, tagIds: ["tag_house"], dateCreated: 10, dateModified: 20 };
  const latestTagDataRef = { current: { ...defaultTagData, tracks: { [uri]: original } } as TagDataStructure };
  const sync = vi.fn();
  const { result } = renderHook(() => useTagDataTrackActions({ tagData: latestTagDataRef.current, latestTagDataRef, setTagData: vi.fn(), emitUserTrackAddedEvent: vi.fn(), onSyncTrack: sync, onSyncMultipleTracks: undefined }));
  trackEditHistory.select("single", [uri]);
  act(() => { result.current.fillMissingAudioFeatures(uri, { bpm: 123, camelotKey: "11A" }); });
  expect(latestTagDataRef.current.tracks[uri]).toMatchObject({ bpm: 123, camelotKey: "11A", dateCreated: 10, dateModified: 20 });
  expect(trackEditHistory.getSnapshot().undo).toEqual([]);
  await vi.advanceTimersByTimeAsync(1000);
  expect(sync).toHaveBeenCalledWith(uri, latestTagDataRef.current.tracks[uri]);
});

it("sends restored bulk values rather than an older saved batch to Smart Playlists", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const uri = `spotify:track:${"a".repeat(22)}`;
  const original = { name: "Song", artists: "Artist", rating: 1, energy: 0, bpm: null, tagIds: [], dateModified: 20 };
  const initial = { ...defaultTagData, tracks: { [uri]: original } } as TagDataStructure;
  await indexedDBStorage.saveAll(initial);
  const latestTagDataRef = { current: initial };
  const sync = vi.fn();
  const { result } = renderHook(() => useTagDataTrackActions({ tagData: initial, latestTagDataRef, setTagData: vi.fn(), emitUserTrackAddedEvent: vi.fn(), onSyncTrack: undefined, onSyncMultipleTracks: sync }));
  await act(async () => { await result.current.applyBatchTagUpdates([{ trackUri: uri, toAdd: [], toRemove: [], newRating: 4 }]); });
  latestTagDataRef.current = initial;
  await vi.advanceTimersByTimeAsync(1000);
  expect(sync).toHaveBeenCalledWith({ [uri]: original });
});

// A bulk save must count distinct newly annotated songs and use the most recent
// snapshot even when two saves occur before React has rendered the first one.
describe("manual bulk additions", () => {
  it("emits new song identities once and preserves consecutive saves", async () => {
    const latestTagDataRef = { current: { ...defaultTagData, tracks: {} } as TagDataStructure };
    const setTagData = vi.fn();
    const emitUserTrackAddedEvent = vi.fn();
    const { result } = renderHook(() => useTagDataTrackActions({
      tagData: latestTagDataRef.current, latestTagDataRef, setTagData,
      emitUserTrackAddedEvent, onSyncTrack: undefined, onSyncMultipleTracks: undefined,
    }));
    await act(async () => {
      await result.current.applyBatchTagUpdates([{ trackUri: "spotify:track:first", toAdd: [], toRemove: [], newRating: 5 }]);
      await result.current.applyBatchTagUpdates([
        { trackUri: "spotify:track:first", toAdd: [], toRemove: [], newRating: 4 },
        { trackUri: "spotify:track:second", toAdd: [], toRemove: [], newRating: 5 },
      ]);
    });
    expect(emitUserTrackAddedEvent.mock.calls).toEqual([[["spotify:track:first"]], [["spotify:track:second"]]]);
    expect(latestTagDataRef.current.tracks["spotify:track:first"].rating).toBe(4);
    expect(latestTagDataRef.current.tracks["spotify:track:second"].rating).toBe(5);
    await act(async () => { await result.current.applyBatchTagUpdates([{ trackUri: "spotify:track:empty", toAdd: [], toRemove: [], newRating: 0 }]); });
    expect(emitUserTrackAddedEvent).toHaveBeenCalledTimes(2);
  });
});

// Rating a new song waits for its audio features, so a second song rated in
// the meantime must not overwrite the first one when both finish.
describe("rating several new songs at once", () => {
  it("keeps every rating when new songs finish saving out of order", async () => {
    const { spotifyApiService } = await import("@/services/SpotifyApiService");
    const pendingFeatures = new Map<string, (value: { bpm: number; camelotKey: string }) => void>();
    const fetchAudioFeatures = vi
      .spyOn(spotifyApiService, "fetchAudioFeatures")
      .mockImplementation(
        (trackUri: string) =>
          new Promise((resolve) => {
            pendingFeatures.set(trackUri, resolve as never);
          }) as never,
      );
    const latestTagDataRef = { current: { ...defaultTagData, tracks: {} } as TagDataStructure };
    const { result } = renderHook(() => useTagDataTrackActions({
      tagData: latestTagDataRef.current, latestTagDataRef, setTagData: vi.fn(),
      emitUserTrackAddedEvent: vi.fn(), onSyncTrack: undefined, onSyncMultipleTracks: undefined,
    }));
    const metadata = (name: string) => ({
      name, artists: "Artist", albumName: "Album", albumUri: "spotify:album:one", albumImageUrl: null,
    });

    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = result.current.setRating("spotify:track:first", 4, metadata("First"));
      second = result.current.setRating("spotify:track:second", 3, metadata("Second"));
    });
    await act(async () => {
      pendingFeatures.get("spotify:track:second")?.({ bpm: 120, camelotKey: "8A" });
      await second;
      pendingFeatures.get("spotify:track:first")?.({ bpm: 90, camelotKey: "1B" });
      await first;
    });

    expect(latestTagDataRef.current.tracks["spotify:track:first"]).toMatchObject({ rating: 4, bpm: 90 });
    expect(latestTagDataRef.current.tracks["spotify:track:second"]).toMatchObject({ rating: 3, bpm: 120 });
    fetchAudioFeatures.mockRestore();
  });

  it("keeps the latest rating when a new song is rated twice while saving", async () => {
    const { spotifyApiService } = await import("@/services/SpotifyApiService");
    let finishFeatures!: (value: { bpm: number; camelotKey: string }) => void;
    const fetchAudioFeatures = vi
      .spyOn(spotifyApiService, "fetchAudioFeatures")
      .mockImplementation(() => new Promise((resolve) => { finishFeatures = resolve as never; }) as never);
    const latestTagDataRef = { current: { ...defaultTagData, tracks: {} } as TagDataStructure };
    const emitUserTrackAddedEvent = vi.fn();
    const { result } = renderHook(() => useTagDataTrackActions({
      tagData: latestTagDataRef.current, latestTagDataRef, setTagData: vi.fn(),
      emitUserTrackAddedEvent, onSyncTrack: undefined, onSyncMultipleTracks: undefined,
    }));
    const metadata = { name: "Song", artists: "Artist", albumUri: "spotify:album:one" };

    let ratings!: Promise<void[]>;
    act(() => {
      ratings = Promise.all([
        result.current.setRating("spotify:track:song", 4, metadata),
        result.current.setRating("spotify:track:song", 4.5, metadata),
      ]);
    });
    await act(async () => {
      finishFeatures({ bpm: 100, camelotKey: "5A" });
      await ratings;
    });

    expect(fetchAudioFeatures).toHaveBeenCalledTimes(1);
    expect(latestTagDataRef.current.tracks["spotify:track:song"].rating).toBe(4.5);
    expect(emitUserTrackAddedEvent.mock.calls).toEqual([[["spotify:track:song"]]]);
    fetchAudioFeatures.mockRestore();
  });
});

// Tag origin: the editor notes how a tag changed so the delayed save can send it to Community.
describe("tag origin from the song editor and tag delete", () => {
  afterEach(() => { window.__tagifyTagMethodNotes?.clear(); });

  it("notes a tag picked for one song as typed and a deleted tag as bulk, without storing either on the song", async () => {
    const { takeTagMethods } = await import("@/services/sync/SyncLocalState");
    const uri = `spotify:track:${"b".repeat(22)}`;
    const song = { name: "Song", artists: "Artist", rating: 1, energy: 0, bpm: null, tagIds: ["tag_old"], dateCreated: 10, dateModified: 20 };
    const latestTagDataRef = { current: { ...defaultTagData, tracks: { [uri]: song } } as TagDataStructure };
    const setTagData = vi.fn((update: TagDataStructure | ((current: TagDataStructure) => TagDataStructure)) => {
      latestTagDataRef.current = typeof update === "function" ? update(latestTagDataRef.current) : update;
    });
    const { result } = renderHook(() => useTagDataTrackActions({ tagData: latestTagDataRef.current, latestTagDataRef, setTagData, emitUserTrackAddedEvent: vi.fn(), onSyncTrack: undefined, onSyncMultipleTracks: undefined }));

    await act(async () => { await result.current.toggleTagSingleTrack(uri, "tag_house"); });
    expect(latestTagDataRef.current.tracks[uri]).not.toHaveProperty("tagMethods");
    expect(takeTagMethods(uri, ["tag_old"], ["tag_old", "tag_house"])).toEqual({ tag_house: "typed" });

    act(() => { result.current.replaceTaxonomy(latestTagDataRef.current.taxonomy, ["tag_old"]); });
    expect(latestTagDataRef.current.tracks[uri].tagIds).toEqual(["tag_house"]);
    expect(takeTagMethods(uri, ["tag_old", "tag_house"], ["tag_house"])).toEqual({ tag_old: "bulk" });
  });
});

describe("clearing a song's tags", () => {
  const renderActions = (tracks: TagDataStructure["tracks"]) => {
    const latestTagDataRef = { current: { ...defaultTagData, tracks } as TagDataStructure };
    const { result } = renderHook(() => useTagDataTrackActions({ tagData: latestTagDataRef.current, latestTagDataRef, setTagData: vi.fn(), emitUserTrackAddedEvent: vi.fn(), onSyncTrack: vi.fn(), onSyncMultipleTracks: undefined }));
    return { latestTagDataRef, result };
  };

  it("removes every tag as one Undo step and keeps rating and energy", async () => {
    const { trackEditHistory } = await import("@/services/TrackEditHistory");
    trackEditHistory.clear();
    const uri = `spotify:track:${"c".repeat(22)}`;
    const original = { name: "Song", artists: "Artist", rating: 4, energy: 6, bpm: 120, tagIds: ["tag_house", "tag_night"], dateCreated: 10, dateModified: 20 };
    const { latestTagDataRef, result } = renderActions({ [uri]: original });
    trackEditHistory.select("single", [uri]);
    act(() => { result.current.clearTrackTags(uri); });
    expect(latestTagDataRef.current.tracks[uri]).toMatchObject({ tagIds: [], rating: 4, energy: 6, bpm: 120, dateCreated: 10 });
    expect(latestTagDataRef.current.tracks[uri].dateModified).toBeGreaterThan(20);
    const undo = trackEditHistory.getSnapshot().undo;
    expect(undo).toHaveLength(1);
    expect(undo[0].changes[uri].before).toMatchObject({ tagIds: ["tag_house", "tag_night"] });
  });

  it("forgets a song that only had tags, and does nothing for a song without tags", async () => {
    const { trackEditHistory } = await import("@/services/TrackEditHistory");
    trackEditHistory.clear();
    const tagged = `spotify:track:${"d".repeat(22)}`;
    const rated = `spotify:track:${"e".repeat(22)}`;
    const ratedOnly = { name: "Other", artists: "Artist", rating: 3, energy: 0, bpm: null, tagIds: [], dateCreated: 10, dateModified: 20 };
    const { latestTagDataRef, result } = renderActions({
      [tagged]: { name: "Song", artists: "Artist", rating: 0, energy: 0, bpm: null, tagIds: ["tag_house"], dateCreated: 10, dateModified: 20 },
      [rated]: ratedOnly,
    });
    act(() => { result.current.clearTrackTags(tagged); result.current.clearTrackTags(rated); });
    expect(latestTagDataRef.current.tracks[tagged]).toBeUndefined();
    expect(latestTagDataRef.current.tracks[rated]).toBe(ratedOnly);
  });
});

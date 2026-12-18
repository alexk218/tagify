import { IDBFactory } from "fake-indexeddb";
import { afterEach, expect, it, vi } from "vitest";
import { defaultTagData } from "@/constants/defaultTagData";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { recordingAnnotations } from "@/features/recording-reuse/utils/recordingReuse";
import type { TagDataStructure, TrackData } from "@/types/tagData";
import { persistTagDataDiff } from "../tagData.persistence";
import { rebaseRecord } from "../tagData.rebase";

// A save on the Tagify page now tells Spotify's views exactly which songs it
// wrote, so they show them without reading the whole library again. What is
// announced must be what was saved, and the save must write what it did before.

const identity = { isrc: "USABC2400001", artistIds: ["a".repeat(22)], durationMs: 180000, name: "Song" };
const song = (changes: Partial<TrackData> = {}): TrackData => ({
  rating: 3, energy: 4, bpm: 120, tagIds: [], name: "Song", albumName: "Original", dateCreated: 10, dateModified: 20, ...changes,
});
const rock = Object.values(defaultTagData.taxonomy.tagsById).find((tag) => tag.name === "Rock")!.id;

afterEach(() => { indexedDBStorage.resetConnection(); localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** A library where "a" and its compilation release "b" are linked, as the Tagify page loaded it. */
async function openLibrary(account: string): Promise<TagDataStructure> {
  indexedDBStorage.resetConnection();
  vi.stubGlobal("indexedDB", new IDBFactory());
  localStorage.setItem("tagify:sync:account-id", account);
  await indexedDBStorage.init();
  await indexedDBStorage.saveAll({
    ...defaultTagData,
    tracks: {
      a: song(),
      b: song({ rating: 0, energy: 0, albumName: "Compilation", dateModified: 30 }),
      c: song({ name: "Other", dateModified: 40 }),
      gone: song({ name: "Gone", dateModified: 50 }),
    },
  });
  const loaded = await indexedDBStorage.loadAllStrict();
  await indexedDBStorage.linkRecordings(Object.fromEntries(["a", "b"].map((uri) => [
    uri, { identity, annotations: recordingAnnotations(loaded.tracks[uri]) },
  ])), "a", false);
  const page = await indexedDBStorage.loadAllStrict();
  // Saved elsewhere after the page read the library: a tag on "a" (and its
  // linked release), and "gone" removed.
  await indexedDBStorage.patchTracks({ a: (current) => ({ ...current!, tagIds: [rock] }), gone: () => null });
  return page;
}

/** The page rates "a" five stars and removes "c" and "gone". */
function pageEdit(page: TagDataStructure): TagDataStructure {
  const { c: _c, gone: _gone, ...kept } = page.tracks;
  return { ...page, tracks: { ...kept, a: { ...page.tracks.a, rating: 5, dateModified: 99 } } };
}

it("announces exactly the songs it saved, including linked releases and removed songs", async () => {
  vi.spyOn(Date, "now").mockReturnValue(5_000);
  const page = await openLibrary("persistence-saved-announced");

  const saved = await persistTagDataDiff(page, pageEdit(page));

  const stored = await indexedDBStorage.loadAllStrict();
  expect(stored.tracks.a).toMatchObject({ rating: 5, tagIds: [rock], dateModified: 99 });
  expect(stored.tracks.b).toMatchObject({ rating: 5, tagIds: [rock], albumName: "Compilation" });
  expect(stored.tracks.c).toBeUndefined();
  expect(stored.tracks.gone).toBeUndefined();
  expect(saved).toEqual({
    tracks: { a: stored.tracks.a, b: stored.tracks.b, c: null, gone: null },
    otherRecords: false,
  });
});

it("writes the same songs, linked releases and edit history the earlier save wrote", async () => {
  vi.spyOn(Date, "now").mockReturnValue(5_000);
  let ids = 0;
  vi.spyOn(crypto, "randomUUID").mockImplementation(() => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`);
  const write = async (account: string, save: (page: TagDataStructure, next: TagDataStructure) => Promise<unknown>) => {
    ids = 0;
    const page = await openLibrary(account);
    await save(page, pageEdit(page));
    return { library: await indexedDBStorage.loadAllStrict(), undo: await indexedDBStorage.getLatestBulkUndo() };
  };

  const now = await write("persistence-saved-now", persistTagDataDiff);
  const before = await write("persistence-saved-before", async (page, next) => {
    // The earlier save: whole records rebased on `previous`, then removals.
    const upserts = new Map(Object.entries(next.tracks).filter(([uri, track]) => page.tracks[uri] !== track));
    expect(await indexedDBStorage.saveTracks(upserts, page.tracks)).toBe(true);
    await indexedDBStorage.patchTracks(Object.fromEntries(["c", "gone"].map((uri) => [uri, (current: TrackData | null) => {
      if (!current) return undefined;
      const kept = rebaseRecord(page.tracks[uri], { ...page.tracks[uri], rating: 0, energy: 0, tagIds: [] }, current);
      return kept && (kept.rating || kept.energy || kept.tagIds.length || kept.recordingGroupId) ? kept : null;
    }])));
  });

  expect(now.library.tracks).toEqual(before.library.tracks);
  expect(Object.keys(now.library.tracks)).toEqual(Object.keys(before.library.tracks));
  expect(now.undo).toEqual(before.undo);
});

it("says when tags, playlists or artists were saved too, so views read the library", async () => {
  const page = await openLibrary("persistence-saved-other");
  const renamed = { ...page.taxonomy, tagsById: { ...page.taxonomy.tagsById, [rock]: { ...page.taxonomy.tagsById[rock], name: "Krautrock" } } };
  expect(await persistTagDataDiff(page, { ...page, taxonomy: renamed })).toEqual({ tracks: {}, otherRecords: true });

  const latest = await indexedDBStorage.loadAllStrict();
  const playlist = { rating: 4, energy: 0, tagIds: [], dateCreated: 1, dateModified: 1 };
  const withPlaylist = { ...latest, playlists: { ...latest.playlists, "spotify:playlist:p": playlist } };
  expect(await persistTagDataDiff(latest, withPlaylist)).toEqual({ tracks: {}, otherRecords: true });
});

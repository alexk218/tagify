import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defaultTagData } from "@/constants/defaultTagData";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { getTagifyDatabaseName } from "@/services/sync/SyncLocalState";
import { recordingAnnotations } from "@/features/recording-reuse/utils/recordingReuse";
import { TAG_DATA_SCHEMA_VERSION } from "@/utils/tagTaxonomy";
import type { TagDataStructure, TrackData } from "@/types/tagData";
import { reuseUnchanged } from "../tagData.rebase";
import { readSavedTracks } from "../tagData.savedTracks";

// Songs changed on another device, or filled in by the song-details fill, are
// shown by reading only those songs. The page must show exactly what reading
// the whole library shows: the same records, order, linked-release checks,
// saved dates and reused objects.

const song = (id: string) => `spotify:track:${id.repeat(22)}`;
const [plain, other, linked, linkedCopy, mismatched, mismatchedCopy, added] = ["p", "o", "x", "y", "m", "n", "a"].map(song);
const identity = { isrc: "USABC2400001", artistIds: ["a".repeat(22)], durationMs: 180000, name: "Linked" };
const record = (changes: Partial<TrackData> = {}): TrackData => ({
  name: "Song", artists: "Artist", rating: 3, energy: 2, bpm: 120, camelotKey: null, tagIds: [], dateCreated: 10, dateModified: 20, ...changes,
});
const rock = Object.values(defaultTagData.taxonomy.tagsById).find((tag) => tag.name === "Rock")!.id;

/** Writes a song exactly as given, as a sync from another device does. */
async function writeStored(uri: string, track: TrackData | null) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(getTagifyDatabaseName());
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("tracks", "readwrite");
    if (track) tx.objectStore("tracks").put({ uri, ...track }); else tx.objectStore("tracks").delete(uri);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}
const stored = async (uri: string) => (await indexedDBStorage.getRecordingTracks([uri]))[uri];

let base: TagDataStructure;
beforeEach(async () => {
  indexedDBStorage.resetConnection();
  vi.stubGlobal("indexedDB", new IDBFactory());
  localStorage.setItem("tagify:sync:account-id", "saved-tracks");
  await indexedDBStorage.init();
  await indexedDBStorage.saveAll({
    ...JSON.parse(JSON.stringify(defaultTagData)),
    schemaVersion: TAG_DATA_SCHEMA_VERSION,
    tracks: {
      [plain]: record({ tagIds: [rock] }),
      [other]: record({ name: "Other", rating: 5 }),
      [linked]: record({ name: "Linked", albumName: "Album" }),
      [linkedCopy]: record({ name: "Linked", albumName: "Compilation", rating: 0, energy: 0 }),
      // Linked releases whose ratings disagree: a whole-library read shows them unlinked.
      [mismatched]: record({ name: "Mismatched", recordingGroupId: "mismatched", recordingIdentity: identity, rating: 4 }),
      [mismatchedCopy]: record({ name: "Mismatched", recordingGroupId: "mismatched", recordingIdentity: identity, rating: 1 }),
    },
  });
  const loaded = await indexedDBStorage.loadAllStrict();
  await indexedDBStorage.linkRecordings(Object.fromEntries([linked, linkedCopy].map((uri) => [
    uri, { identity, annotations: recordingAnnotations(loaded.tracks[uri]) },
  ])), linked, false);
  base = await indexedDBStorage.loadAllStrict();
  expect(base.tracks[linkedCopy].recordingGroupId).toBe(base.tracks[linked].recordingGroupId);
  expect(base.tracks[mismatched].recordingGroupId).toBeUndefined();
});

afterEach(() => { indexedDBStorage.resetConnection(); localStorage.clear(); vi.unstubAllGlobals(); });

/** The page's library after showing `uris` read alone, and after reading everything. */
async function expectSameAsWholeRead(page: TagDataStructure, uris: string[]) {
  const partial = await readSavedTracks(page, uris);
  expect(partial).not.toBeNull();
  const shown = reuseUnchanged(page, partial!);
  const wholeRead = reuseUnchanged(page, await indexedDBStorage.loadAllStrict());
  expect(shown.tracks).toStrictEqual(wholeRead.tracks);
  expect(Object.keys(shown.tracks)).toEqual(Object.keys(wholeRead.tracks));
  expect(shown.tracks === page.tracks).toBe(wholeRead.tracks === page.tracks);
  for (const uri of Object.keys(wholeRead.tracks)) {
    expect(shown.tracks[uri] === page.tracks[uri], uri).toBe(wholeRead.tracks[uri] === page.tracks[uri]);
  }
  expect(shown.taxonomy).toBe(wholeRead.taxonomy);
  expect(shown.playlists).toBe(wholeRead.playlists);
  expect(shown.artists).toBe(wholeRead.artists);
  return shown;
}

// The page can list songs in another order than a whole read (songs it added are last).
const pages = () => [base, { ...base, tracks: Object.fromEntries(Object.entries(base.tracks).reverse()) }];

it("shows a changed song, keeping its saved date, as a whole-library read does", async () => {
  await writeStored(plain, { ...(await stored(plain)), rating: 5, durationMs: 200_000, dateModified: 77 });
  for (const page of pages()) {
    const shown = await expectSameAsWholeRead(page, [plain]);
    expect(shown.tracks[plain]).toMatchObject({ rating: 5, durationMs: 200_000, dateModified: 77 });
  }
});

it("shows linked releases a synced song reached, though only that song was named", async () => {
  await writeStored(linked, { ...(await stored(linked)), energy: 8 });
  await writeStored(linkedCopy, { ...(await stored(linkedCopy)), energy: 8 });
  for (const page of pages()) {
    const shown = await expectSameAsWholeRead(page, [linked]);
    expect(shown.tracks[linkedCopy].energy).toBe(8);
  }
});

it("links releases again once their ratings agree, and unlinks them when they stop agreeing", async () => {
  const before = await stored(mismatchedCopy);
  await writeStored(mismatchedCopy, { ...before, rating: 4 });
  for (const page of pages()) {
    const shown = await expectSameAsWholeRead(page, [mismatchedCopy]);
    expect(shown.tracks[mismatched].recordingGroupId).toBe("mismatched");
  }
  await writeStored(mismatchedCopy, before);
  await writeStored(linkedCopy, { ...(await stored(linkedCopy)), rating: 1 });
  for (const page of pages()) {
    const shown = await expectSameAsWholeRead(page, [linkedCopy]);
    expect(shown.tracks[linked].recordingGroupId).toBeUndefined();
  }
});

it("shows a newly saved song in a whole-library read's order, and changes nothing when nothing changed", async () => {
  for (const page of pages()) expect((await expectSameAsWholeRead(page, [plain, other])).tracks).toBe(page.tracks);
  await writeStored(added, record({ name: "Added" }));
  for (const page of pages()) expect((await expectSameAsWholeRead(page, [added])).tracks[added]).toMatchObject({ name: "Added" });
});

it("leaves removed songs and changed tags to a whole-library read", async () => {
  await writeStored(other, null);
  expect(await readSavedTracks(base, [plain, other])).toBeNull();
  await writeStored(other, base.tracks[other]);
  expect(await indexedDBStorage.saveTaxonomy((current) => ({
    ...current, tagsById: { ...current.tagsById, [rock]: { ...current.tagsById[rock], name: "Krautrock" } },
  }), { captureSync: false })).toBe(true);
  expect(await readSavedTracks(base, [plain])).toBeNull();
});

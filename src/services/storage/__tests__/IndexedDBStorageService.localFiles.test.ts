import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defaultTagData } from "@/constants/defaultTagData";
import type { TrackData } from "@/types/tagData";
import { indexedDBStorage } from "../IndexedDBStorageService";
import { countIdb } from "./idbCounters";

// Sync reads this device's local files on every run. They must come back exactly as reading the
// whole library gives them (links checked against every linked song, dates as saved), without
// reading every Spotify song.

const identity = (isrc: string) => ({ isrc, artistIds: ["4f5V3PQ66nIrBCqugJtaGn"], durationMs: 200_000, name: "Song" });
const tag = Object.keys(defaultTagData.taxonomy.tagsById)[0];
const song = (overrides: Partial<TrackData> = {}): TrackData => ({ rating: 3, energy: 0, bpm: null, tagIds: [tag], dateCreated: 1, dateModified: 2, ...overrides });

const library: Record<string, TrackData> = {
  "spotify:track:0000000000000000000001": song(),
  "spotify:track:0000000000000000000002": song({ recordingIdentity: identity("USAAA2600001"), recordingGroupId: "same" }),
  "spotify:track:0000000000000000000003": song({ rating: 1, recordingIdentity: identity("USAAA2600002"), recordingGroupId: "different" }),
  "spotify:track:0000000000000000000004": song({ name: "Unrelated" }),
  // A plain local file, with fields in an older order and a legacy extra field kept as is.
  "spotify:local:Band:Demo:Plain:200": { dateModified: 5, tagIds: [tag, tag], rating: 4, energy: 2, bpm: 90, keptField: "kept" } as unknown as TrackData,
  // Linked to a Spotify release with the same tagging: the link stays.
  "spotify:local:Band:Demo:Same:200": song({ recordingIdentity: identity("USAAA2600001"), recordingGroupId: "same" }),
  // Linked to a Spotify release with different tagging: loading drops the link.
  "spotify:local:Band:Demo:Different:200": song({ recordingIdentity: identity("USAAA2600002"), recordingGroupId: "different", recordingGroupConfirmed: true }),
  // A link without a song identity is not a link.
  "spotify:local:Band:Demo:NoIdentity:200": song({ recordingGroupId: "orphan" }),
  // Sorts just before and after local files.
  "spotify:loca": song(),
  "spotify:local;x": song(),
  "spotify:localfile": song(),
};

beforeEach(async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  localStorage.setItem("tagify:sync:account-id", "local-file-reads");
  expect(await indexedDBStorage.init()).toBe(true);
  // A restore stores songs as given, so the records keep the shapes above.
  expect(await indexedDBStorage.saveAll({ ...defaultTagData, tracks: library, smartPlaylists: [] })).toBe(true);
});
afterEach(() => { indexedDBStorage.resetConnection(); localStorage.clear(); vi.unstubAllGlobals(); });

it("reads local files exactly as reading the whole library gives them", async () => {
  const whole = (await indexedDBStorage.loadAllStrict()).tracks;
  const expected = Object.fromEntries(Object.entries(whole).filter(([uri]) => uri.startsWith("spotify:local:")));
  expect(Object.keys(expected)).toHaveLength(4);
  expect(expected["spotify:local:Band:Demo:Different:200"].recordingGroupId).toBeUndefined();
  expect(expected["spotify:local:Band:Demo:Same:200"].recordingGroupId).toBe("same");

  const counter = countIdb({ measureBytes: false });
  const local = await indexedDBStorage.loadLocalFileTracks();
  counter.stop();

  expect(JSON.stringify(local)).toBe(JSON.stringify(expected));
  expect(counter.counts.tracks?.fullReads ?? 0).toBe(0);
  // The four local files, then each of their links: two Spotify releases and the local files themselves.
  expect(counter.counts.tracks?.readRecords).toBe(4);
  expect(counter.counts["tracks#by-recording-group"]?.readRecords).toBe(5);
});

it("finds nothing in a library without local files", async () => {
  expect(await indexedDBStorage.saveAll({ ...defaultTagData, tracks: { "spotify:track:0000000000000000000001": song() }, smartPlaylists: [] })).toBe(true);
  expect(await indexedDBStorage.loadLocalFileTracks()).toEqual({});
});

it("stops like reading the whole library does while saved Smart Playlists need recovery", async () => {
  const db = (indexedDBStorage as unknown as { db: IDBDatabase }).db;
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction("smartPlaylists", "readwrite");
    transaction.objectStore("smartPlaylists").put({ id: "unreadable", criteria: "not a rule" });
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
  await expect(indexedDBStorage.loadAllStrict()).rejects.toThrow("Your saved Smart Playlists need recovery before syncing.");
  await expect(indexedDBStorage.loadLocalFileTracks()).rejects.toThrow("Your saved Smart Playlists need recovery before syncing.");
});

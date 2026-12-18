import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SmartPlaylistCriteria } from "@/features/smart-playlists/model/smartPlaylist.types";
import { normalizeSmartPlaylistCriteriaList } from "@/features/tag-data/utils/tagData.schema";
import { getTagifyDatabaseName } from "@/services/sync/SyncLocalState";
import { indexedDBStorage, sameStoredValue } from "../IndexedDBStorageService";
import { countIdb } from "./idbCounters";

// A Smart Playlist save used to clear the store and write every playlist, membership lists
// included. It now deletes only removed playlists and writes only new or changed ones; what the
// store holds afterwards must be exactly what clearing and rewriting would have left.

const playlist = (id: string, members: number, overrides: Partial<SmartPlaylistCriteria> = {}): SmartPlaylistCriteria => ({
  id, playlistId: `spotify:playlist:${id}`, playlistName: `Playlist ${id}`, isActive: true, createdAt: 1, lastSyncAt: 2,
  smartPlaylistTrackUris: Array.from({ length: members }, (_, index) => `spotify:track:${id}${String(index).padStart(21, "0")}`),
  criteria: { includeTagClauses: [], clauseConnectors: [], ratingFilters: [], energyMinFilter: null, energyMaxFilter: null, bpmMinFilter: null, bpmMaxFilter: null },
  ...overrides,
});

/** The raw records, in store order. */
async function storedRecords(): Promise<unknown[]> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(getTagifyDatabaseName());
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction("smartPlaylists").objectStore("smartPlaylists").getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { database.close(); }
}
/** What clearing the store and writing every playlist would leave: the normalized list in key order. */
const rewritten = (playlists: SmartPlaylistCriteria[]) =>
  JSON.stringify(normalizeSmartPlaylistCriteriaList(playlists).sort((a, b) => (a.id! < b.id! ? -1 : 1)));

beforeEach(async () => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  localStorage.setItem("tagify:sync:account-id", "smart-playlist-writes");
  expect(await indexedDBStorage.init()).toBe(true);
  expect(await indexedDBStorage.saveSmartPlaylists([playlist("a", 300), playlist("b", 200), playlist("c", 100)])).toBe(true);
});
afterEach(() => { indexedDBStorage.resetConnection(); localStorage.clear(); vi.unstubAllGlobals(); });

describe("saving Smart Playlists", () => {
  it("writes only the playlist whose membership changed, without clearing the others", async () => {
    const counter = countIdb();
    const saved = await indexedDBStorage.saveSmartPlaylists((current) => current.map((item) => item.id === "b"
      ? { ...item, smartPlaylistTrackUris: [...item.smartPlaylistTrackUris, "spotify:track:new"], lastSyncAt: 3 } : item));
    counter.stop();

    expect(saved).toBe(true);
    expect(counter.counts.smartPlaylists).toMatchObject({ clears: 0, deletes: 0, puts: 1 });
    expect(counter.keyedPuts.filter((put) => put.store === "smartPlaylists").map((put) => put.key)).toEqual(["b"]);
    // The library's "last changed" time is still updated, as before.
    expect(counter.keyedPuts.some((put) => put.store === "metadata")).toBe(true);
    const expected = [playlist("a", 300), { ...playlist("b", 200), smartPlaylistTrackUris: [...playlist("b", 200).smartPlaylistTrackUris, "spotify:track:new"], lastSyncAt: 3 }, playlist("c", 100)];
    expect(JSON.stringify(await storedRecords())).toBe(rewritten(expected));
  });

  it("deletes a removed playlist and writes a new one, leaving the rest as they were", async () => {
    const counter = countIdb();
    await indexedDBStorage.saveSmartPlaylists((current) => [...current.filter((item) => item.id !== "a"), playlist("d", 5)]);
    counter.stop();

    expect(counter.counts.smartPlaylists).toMatchObject({ clears: 0, deletes: 1, puts: 1 });
    expect(JSON.stringify(await storedRecords())).toBe(rewritten([playlist("b", 200), playlist("c", 100), playlist("d", 5)]));
  });

  it("rewrites a playlist saved in an older shape, exactly as clearing and rewriting did", async () => {
    // Keys in another order than the normalized playlist has them.
    const { smartPlaylistTrackUris, ...rest } = playlist("c", 100);
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(getTagifyDatabaseName());
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction("smartPlaylists", "readwrite");
      transaction.objectStore("smartPlaylists").put({ smartPlaylistTrackUris, ...rest });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    database.close();

    const counter = countIdb();
    await indexedDBStorage.saveSmartPlaylists((current) => current.map((item) => item.id === "a" ? { ...item, playlistName: "Renamed" } : item));
    counter.stop();

    expect(counter.keyedPuts.filter((put) => put.store === "smartPlaylists").map((put) => put.key)).toEqual(["a", "c"]);
    expect(JSON.stringify(await storedRecords())).toBe(rewritten([{ ...playlist("a", 300), playlistName: "Renamed" }, playlist("b", 200), playlist("c", 100)]));
  });

  it("writes nothing when the update returns the list it was given", async () => {
    const counter = countIdb();
    expect(await indexedDBStorage.saveSmartPlaylists((current) => current)).toBe(true);
    counter.stop();
    expect(counter.keyedPuts).toEqual([]);
    expect(counter.counts.smartPlaylists).toMatchObject({ clears: 0, deletes: 0, puts: 0 });
  });

  it("saves nothing at all when the new list repeats a playlist", async () => {
    const before = JSON.stringify(await storedRecords());
    expect(await indexedDBStorage.saveSmartPlaylists([playlist("a", 1), playlist("a", 2)])).toBe(false);
    expect(JSON.stringify(await storedRecords())).toBe(before);
  });
});

describe("sameStoredValue", () => {
  it("matches only values that would be stored identically", () => {
    expect(sameStoredValue({ a: 1, b: [1, "x", null] }, { a: 1, b: [1, "x", null] })).toBe(true);
    expect(sameStoredValue({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(false);
    expect(sameStoredValue({ a: undefined }, {})).toBe(false);
    expect(sameStoredValue({ a: undefined }, { a: undefined })).toBe(true);
    expect(sameStoredValue([1, 2], [1, 2, 3])).toBe(false);
    // eslint-disable-next-line no-sparse-arrays
    expect(sameStoredValue([1, , 3], [1, undefined, 3])).toBe(false);
    expect(sameStoredValue(NaN, NaN)).toBe(true);
    expect(sameStoredValue(0, -0)).toBe(false);
    expect(sameStoredValue(new Date(1), new Date(1))).toBe(false);
    expect(sameStoredValue({ a: [] }, { a: {} })).toBe(false);
    expect(sameStoredValue(null, undefined)).toBe(false);
  });
});

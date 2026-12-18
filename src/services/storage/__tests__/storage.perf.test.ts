// Measures storage work for a heavy user. Skipped unless TAGIFY_PERF=1:
//   TAGIFY_PERF=1 SONGS=50000 npx vitest run src/services/storage/__tests__/storage.perf.test.ts
// fake-indexeddb runs in Node, so the milliseconds are only indicative; the counts and sizes
// (records and JSON characters read and written) are what compare before and after.
import { IDBFactory } from "fake-indexeddb";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { TagDataStructure, TrackData } from "@/types/tagData";
import { createPerfLibrary } from "../../../../scripts/tests/fixtures/perf-library";
import { updateSmartPlaylistsInStorage } from "@/features/smart-playlists/utils/smartPlaylist.storage";
import { indexedDBStorage } from "../IndexedDBStorageService";
import { storageService } from "../StorageService";
import { countIdb } from "./idbCounters";

const SONGS = Number(process.env.SONGS || 50_000);
const LOCAL_FILES = 50;
const BULK_EDITS = 10;
const BULK_SIZE = 2_000;
const results: Record<string, unknown> = {};
const skip = !process.env.TAGIFY_PERF;

const account = (name: string) => {
  localStorage.setItem("tagify:sync:account-id", name);
  localStorage.setItem("tagify:idb-migration-status", JSON.stringify({ status: "completed" }));
};
async function freshLibrary(name: string, library: TagDataStructure) {
  indexedDBStorage.resetConnection();
  vi.stubGlobal("indexedDB", new IDBFactory());
  account(name);
  expect(await indexedDBStorage.init()).toBe(true);
  expect(await indexedDBStorage.saveAll(library)).toBe(true);
}
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

describe.skipIf(skip)("storage measurements", () => {
  vi.setConfig({ testTimeout: 900_000, hookTimeout: 900_000 });
  const full = skip ? createPerfLibrary({ songs: 10 }) : createPerfLibrary({ songs: SONGS });
  afterAll(() => {
    console.log(JSON.stringify({ songs: SONGS, results }, null, 2));
    indexedDBStorage.resetConnection();
    vi.unstubAllGlobals();
  });

  // Bulk history size depends on the edits, not on the library: ten bulk edits of 2,000 songs.
  describe("finding 4: bulk Undo/Redo history on every song write", () => {
    const uris = Object.keys(full.tracks).slice(0, BULK_SIZE + 2);
    const library = { ...full, tracks: Object.fromEntries(uris.map((uri) => [uri, full.tracks[uri]])), smartPlaylists: [] };
    const tagId = Object.keys(full.taxonomy.tagsById)[0];
    beforeEach(() => account("perf-bulk"));
    beforeAll(async () => {
      await freshLibrary("perf-bulk", library);
      for (let edit = 0; edit < BULK_EDITS; edit++) {
        await indexedDBStorage.applyBulkTagUpdates(uris.slice(0, BULK_SIZE).map((trackUri) => ({ trackUri, toAdd: edit % 2 ? [] : [tagId], toRemove: edit % 2 ? [tagId] : [], newRating: (edit % 5) + 1 })));
      }
    });
    const measure = async (label: string, write: () => Promise<unknown>) => {
      const counter = countIdb();
      const start = performance.now();
      await write();
      const ms = performance.now() - start;
      counter.stop();
      const history = counter.keyedPuts.filter((put) => put.key === "bulkUndo" || put.key === "bulkRedo");
      results[label] = { ms: Math.round(ms), bulkHistoryPuts: history.length, bulkHistoryBytesWritten: sum(history.map((put) => put.bytes)), metadataBytesRead: counter.counts.metadata?.readBytes ?? 0 };
    };
    it("one song saved by the page", async () => {
      const uri = uris[BULK_SIZE];
      const previous = (await indexedDBStorage.getTrack(uri))!;
      await measure("finding 4: single-song page save", () => indexedDBStorage.saveTracks(new Map([[uri, { ...previous, rating: previous.rating === 5 ? 4 : 5 } as TrackData]]), { [uri]: previous }));
      expect((await indexedDBStorage.getBulkEditHistory()).undo).not.toBeNull();
    });
    it("a background song-details save", async () => {
      await measure("finding 4: background details save", () => indexedDBStorage.rememberRecordingDetails(uris[BULK_SIZE + 1], { name: "Filled name" }));
    });
  });

  // Membership size comes from the full library's Smart Playlists; no songs are needed.
  describe("finding 10: Smart Playlist membership saves", () => {
    beforeEach(() => account("perf-smart"));
    beforeAll(async () => {
      await freshLibrary("perf-smart", { ...full, tracks: {}, playlists: {}, artists: {} });
      // Saved once the way the app saves them (a restore stores them as given).
      expect(await indexedDBStorage.saveSmartPlaylists(await indexedDBStorage.getAllSmartPlaylists())).toBe(true);
    });
    it("one song joins one Smart Playlist", async () => {
      const before = await indexedDBStorage.getAllSmartPlaylists();
      const counter = countIdb();
      const start = performance.now();
      await updateSmartPlaylistsInStorage((current) => current.map((playlist, index) => index === 0
        ? { ...playlist, smartPlaylistTrackUris: [...playlist.smartPlaylistTrackUris, `spotify:track:${"z".repeat(22)}`] }
        : playlist));
      const ms = performance.now() - start;
      counter.stop();
      const store = counter.counts.smartPlaylists;
      results["finding 10: one membership change"] = {
        ms: Math.round(ms), playlists: before.length, totalMembership: sum(before.map((playlist) => playlist.smartPlaylistTrackUris.length)),
        clears: store?.clears ?? 0, playlistPuts: store?.puts ?? 0, bytesWritten: store?.putBytes ?? 0,
      };
    });
  });

  describe("finding 6: local files read for each sync run", () => {
    beforeEach(() => account("perf-local"));
    beforeAll(async () => {
      const tracks = { ...full.tracks };
      for (let index = 0; index < LOCAL_FILES; index++) {
        tracks[`spotify:local:Artist+${index}:Album:Song+${index}:180`] = { rating: 3, energy: 4, bpm: null, tagIds: [], dateCreated: 1_000 + index, dateModified: 2_000 + index, name: `Song ${index}` };
      }
      const start = performance.now();
      await freshLibrary("perf-local", { ...full, tracks });
      results.saveAllMs = Math.round(performance.now() - start);
      expect((await storageService.initialize()).status).toBe("ready");
    });
    it("reads this device's local files", async () => {
      const counter = countIdb();
      const start = performance.now();
      const reader = (storageService as unknown as { loadLocalFileTracks?: () => Promise<Record<string, TrackData>> }).loadLocalFileTracks;
      const local = reader
        ? await reader.call(storageService)
        : Object.fromEntries(Object.entries((await storageService.loadAll()).tracks).filter(([uri]) => uri.startsWith("spotify:local:")));
      const ms = performance.now() - start;
      counter.stop();
      results["finding 6: local-file read per sync run"] = {
        method: reader ? "loadLocalFileTracks" : "loadAll", ms: Math.round(ms), localFiles: Object.keys(local).length,
        trackRecordsRead: counter.counts.tracks?.readRecords ?? 0, bytesRead: sum(Object.values(counter.counts).map((entry) => entry.readBytes)),
      };
      expect(Object.keys(local)).toHaveLength(LOCAL_FILES);
    });
  });
});

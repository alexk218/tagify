// What one action reads from the saved library at a given size, outside the browser
// (fake-indexeddb, so milliseconds are only comparable with each other, not with Spotify).
// "records" counts every record IndexedDB handed back during the action.
import "fake-indexeddb/auto";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { storageService } from "@/services/storage/StorageService";
import { persistTagDataDiff } from "@/features/tag-data/utils/tagData.persistence";
import { announcePageSave } from "@/features/tag-data/utils/tagData.events";
import { rebaseTagData, reuseUnchanged } from "@/features/tag-data/utils/tagData.rebase";
import { readSavedTracks } from "@/features/tag-data/utils/tagData.savedTracks";
import { loadSmartPlaylistsFromStorage } from "@/features/smart-playlists/utils/smartPlaylist.storage";
import { loadTagChoiceData } from "@/features/smart-playlists/utils/smartPlaylist.tagChoiceData";
import { runSongDetailsFill } from "@/features/metadata-backfill/songDetailsFill";
import type { TagDataStructure, TrackData } from "@/types/tagData";

interface Result { label: string; medianMs: number; records: number }

const reads = { records: 0 };
function countRecordsRead() {
  for (const proto of [IDBObjectStore.prototype, IDBIndex.prototype] as Array<Record<string, unknown>>) {
    for (const method of ["get", "getAll"]) {
      const original = proto[method] as (...args: unknown[]) => IDBRequest;
      proto[method] = function (this: unknown, ...args: unknown[]) {
        const request = original.apply(this, args);
        request.addEventListener("success", () => {
          const result = request.result;
          reads.records += Array.isArray(result) ? result.length : result === undefined ? 0 : 1;
        });
        return request;
      };
    }
  }
}

// The page and the extension listen on one window; give the Node stand-in real events.
function realWindowEvents() {
  const target = new EventTarget();
  Object.assign(globalThis, {
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  });
}

async function measure(label: string, runs: number, setup: () => Promise<void> | void, action: () => Promise<unknown>): Promise<Result> {
  await setup();
  await action(); // warm up
  const samples: number[] = [];
  let records = 0;
  for (let index = 0; index < runs; index += 1) {
    await setup();
    reads.records = 0;
    const start = performance.now();
    await action();
    samples.push(performance.now() - start);
    records = reads.records;
  }
  samples.sort((a, b) => a - b);
  return { label, medianMs: Number(samples[Math.floor(samples.length / 2)].toFixed(1)), records };
}

async function openLibrary(account: string, library: TagDataStructure) {
  localStorage.setItem("tagify:sync:account-id", account);
  indexedDBStorage.resetConnection();
  if (!(await indexedDBStorage.init())) throw new Error("fake-indexeddb did not open");
  if (!(await indexedDBStorage.saveAll(library))) throw new Error("fake-indexeddb did not save");
  if ((await storageService.initialize()).status !== "ready") throw new Error("storage not ready");
}

export async function measureLibraryReads({ library, runs }: { library: TagDataStructure; runs: number }) {
  countRecordsRead();
  realWindowEvents();
  localStorage.setItem("tagify:idb-migration-status", JSON.stringify({ status: "completed" }));
  await openLibrary("perf-reads", library);

  const uris = Object.keys(library.tracks);
  const edited = uris[Math.floor(uris.length / 2)];
  let tick = 0;
  const changed = (track: TrackData): TrackData => ({ ...track, rating: (track.rating % 5) + 1, dateModified: track.dateModified! + (++tick) });

  const results: Result[] = [];
  results.push(await measure("whole-library read (loadAllStrict)", runs, () => undefined, () => indexedDBStorage.loadAllStrict()));

  // One tag edit on the Tagify page, then what the extension reads to show it.
  let base: TagDataStructure = await indexedDBStorage.loadAllStrict();
  let detail: { recordsAnnounced?: boolean } = {};
  window.addEventListener("tagify:dataUpdated", (event) => { detail = (event as CustomEvent).detail ?? {}; });
  results.push(await measure("page edit: extension reads to show it", runs, async () => {
    const next = { ...base, tracks: { ...base.tracks, [edited]: changed(base.tracks[edited]) } };
    const saved = await persistTagDataDiff(base, next);
    if (!saved) throw new Error("page edit not saved");
    // The page's save events, as useTagDataPersistence sends them.
    announcePageSave(saved);
    base = next;
  }, async () => {
    // The extension reads the whole library again for a save it wasn't told the records of.
    if (!detail.recordsAnnounced) await indexedDBStorage.loadAllStrict();
  }));

  // One song changed on another device: the remote sync event, and the page showing it.
  base = await indexedDBStorage.loadAllStrict();
  results.push(await measure("remote sync event (1 song): page refresh", runs, async () => {
    const current = (await indexedDBStorage.getTracks([edited])).get(edited)!;
    await indexedDBStorage.saveTracks(new Map([[edited, changed(current)]]), { [edited]: current });
  }, async () => {
    // As useTagData's refresh does for a sync event naming its songs.
    const loaded = (await readSavedTracks(base, [edited])) ?? await storageService.loadAllStrict();
    base = rebaseTagData(base, base, reuseUnchanged(base, loaded));
  }));

  // A Smart Playlist song waiting for a tag choice, and one data event while it waits.
  const playlists = await loadSmartPlaylistsFromStorage();
  await indexedDBStorage.saveSmartPlaylists(playlists.map((playlist, index) => index === 0 ? { ...playlist, isActive: true, pendingTagChoices: [edited] } : playlist));
  results.push(await measure("tag choice pending: one data event", runs, () => undefined, () => loadTagChoiceData()));

  // The song-details fill's 10-minute run when every song already has its details.
  const complete = { ...library, tracks: Object.fromEntries(Object.entries(library.tracks).map(([uri, track]) => [uri, { ...track, durationMs: track.durationMs ?? 200_000, releaseDate: track.releaseDate ?? "2020" }])) };
  await openLibrary("perf-reads-complete", complete);
  results.push(await measure("song-details fill run, nothing left", runs, () => undefined, () => runSongDetailsFill({ paceMs: 0 })));

  return { readsAt: Object.keys(library.tracks).length, results };
}

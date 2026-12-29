import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultTagData } from "@/constants/defaultTagData";
import type { SmartPlaylistCriteria } from "@/features/smart-playlists/model/smartPlaylist.types";
import { markConfirmedMembershipBaselines } from "@/features/smart-playlists/utils/smartPlaylist.storage";
import { recordingAnnotations } from "@/features/recording-reuse/utils/recordingReuse";
import { SmartPlaylistSyncService } from "@/services/SmartPlaylistSyncService";
import { spotifyApiService } from "@/services/SpotifyApiService";
import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { storageService } from "@/services/storage/StorageService";
import type { TrackData } from "@/types/tagData";
import { saveTrackEdits } from "../extensionEdits";

// A song saved on its album, and the same recording on a compilation that Tagify linked by itself.
// Real saved-song storage and Smart Playlist sync; only Spotify is simulated.
const ALBUM = "spotify:track:0InventedSong000000001", COMPILATION = "spotify:track:0InventedSong000000002";
const identity = { isrc: "QZINV2400001", artistIds: ["a".repeat(22)], durationMs: 200_000, name: "Velvet Harbor" };
const SONG: TrackData = { name: "Velvet Harbor", artists: "Paper Lanterns", albumName: "Glass Orchard", rating: 3, energy: 0, bpm: 120, tagIds: [], dateCreated: 1_000, dateModified: 2_000 };
const FIVE_STARS: SmartPlaylistCriteria = {
  id: "smart", playlistId: "invented-playlist", playlistName: "Five stars", isActive: true, createdAt: 1, lastSyncAt: 1, smartPlaylistTrackUris: [],
  criteria: { includeTagClauses: [], clauseConnectors: [], ratingFilters: [5], energyMinFilter: null, energyMaxFilter: null, bpmMinFilter: null, bpmMaxFilter: null },
};
const noted = async () => {
  const { tracks } = await indexedDBStorage.loadAllStrict();
  return [tracks[ALBUM].recordingCopySource, tracks[COMPILATION].recordingCopySource];
};
let members: string[];

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal("indexedDB", new IDBFactory());
  expect(await indexedDBStorage.init()).toBe(true);
  vi.spyOn(storageService, "initialize").mockResolvedValue({ status: "ready" } as never);
  vi.spyOn(storageService, "isReady").mockReturnValue(true);
  members = [];
  vi.spyOn(spotifyApiService, "getAllTrackUrisInPlaylistStrict").mockImplementation(async () => [...members]);
  vi.spyOn(spotifyApiService, "updatePlaylistTracks").mockImplementation(async (_id, added, removed) => {
    members = [...members.filter((uri) => !removed.includes(uri)), ...added];
    return { added, removed, alreadyPresent: [], success: true };
  });
  expect(await indexedDBStorage.saveAll({ ...defaultTagData, tracks: { [ALBUM]: SONG }, smartPlaylists: [FIVE_STARS] })).toBe(true);
  markConfirmedMembershipBaselines([FIVE_STARS], new Set([FIVE_STARS.playlistId]));
  await indexedDBStorage.linkRecordings({
    [ALBUM]: { identity, annotations: recordingAnnotations(SONG) },
    [COMPILATION]: { identity, annotations: recordingAnnotations(undefined), details: { name: SONG.name, artists: SONG.artists, albumName: "Harbor Lights Collected" } },
  }, ALBUM, false);
  expect(await noted()).toEqual([undefined, "linked"]);
});
afterEach(() => {
  indexedDBStorage.resetConnection();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("rating a linked song in Spotify's views", () => {
  it.each<[string, (saved: Record<string, TrackData | null>) => Promise<unknown>]>([
    ["right after the edit", (saved) => new SmartPlaylistSyncService().syncTracks(saved)],
    ["at the next full check", () => new SmartPlaylistSyncService().reconcileAll()],
  ])("adds the release the person rated to a Smart Playlist %s", async (_when, sync) => {
    await sync(await saveTrackEdits([COMPILATION], { rating: 5 }));
    expect(members).toEqual([COMPILATION]);
    expect(await noted()).toEqual([undefined, "tagged"]);
  });

  it("Undo of a change to selected songs takes the note back, and Redo sets it again", async () => {
    await saveTrackEdits([COMPILATION], { rating: 5 }, { undoable: true });
    expect(await noted()).toEqual([undefined, "tagged"]);
    const { id } = (await indexedDBStorage.getLatestBulkUndo())!;
    await indexedDBStorage.undoBulkTagUpdate(id);
    expect((await indexedDBStorage.getTrack(COMPILATION))!.rating).toBe(3);
    expect(await noted()).toEqual([undefined, "linked"]);
    await indexedDBStorage.redoBulkTagUpdate((await indexedDBStorage.getBulkEditHistory()).redo!.id);
    expect((await indexedDBStorage.getTrack(COMPILATION))!.rating).toBe(5);
    expect(await noted()).toEqual([undefined, "tagged"]);
  });
});

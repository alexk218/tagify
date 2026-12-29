import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SmartPlaylistSyncService } from "@/services/SmartPlaylistSyncService";
import {
  SMART_PLAYLIST_MEMBERSHIP_BASELINES_KEY,
} from "@/features/smart-playlists/utils/smartPlaylist.storage";
import { SmartPlaylistCriteria } from "@/features/smart-playlists/model/smartPlaylist.types";
import { TrackData } from "@/types/tagData";

const mocks = vi.hoisted(() => ({
  storage: {
    isReady: vi.fn(() => true),
    getTracks: vi.fn(),
    getTaxonomy: vi.fn(),
    loadAllStrict: vi.fn(),
  },
  spotifyApi: {
    getAllTrackUrisInPlaylistStrict: vi.fn(),
    getTrackUrisForBackgroundSync: vi.fn(),
    updatePlaylistTracks: vi.fn(),
    removeTrackFromPlaylist: vi.fn(),
    addTrackToSpotifyPlaylist: vi.fn(),
    fetchAudioFeatures: vi.fn(),
  },
  spotify: {
    getTrack: vi.fn(),
  },
  isLocalPersistencePaused: vi.fn(() => false),
  flushLocalPersistence: vi.fn().mockResolvedValue(undefined),
  indexed: {
    playlists: [] as SmartPlaylistCriteria[],
    getAllSmartPlaylists: vi.fn(),
    saveSmartPlaylists: vi.fn(),
    patchTracks: vi.fn(),
    getRecordingGroupTracksStrict: vi.fn(),
    getRecordingTracks: vi.fn(async () => ({})),
    getSmartPlaylistSyncState: vi.fn(),
  },
}));

vi.mock("@/services/storage/StorageService", () => ({
  storageService: mocks.storage,
}));
vi.mock("@/services/storage/IndexedDBStorageService", () => ({
  indexedDBStorage: mocks.indexed,
}));
vi.mock("@/services/SpotifyApiService", () => ({
  spotifyApiService: mocks.spotifyApi,
}));
vi.mock("@/services/SpotifyService", () => ({
  spotifyService: mocks.spotify,
}));
vi.mock("@/services/sync/SyncLocalState", () => ({
  isLocalPersistencePaused: mocks.isLocalPersistencePaused,
  flushLocalPersistence: mocks.flushLocalPersistence,
  getTagifyDatabaseName: () => localStorage.getItem("tagify:sync:account-id") ? `tagify-db:${localStorage.getItem("tagify:sync:account-id")}` : "tagify-db",
}));

const criteria = {
  includeTagClauses: [
    { tagIds: ["house"], excludedTagIds: [], operator: "AND" as const },
  ],
  clauseConnectors: [],
  ratingFilters: [5],
  energyMinFilter: 4,
  energyMaxFilter: 8,
  bpmMinFilter: null,
  bpmMaxFilter: null,
};

function playlist(
  overrides: Partial<SmartPlaylistCriteria> = {},
): SmartPlaylistCriteria {
  return {
    playlistId: "playlist-1",
    playlistName: "House",
    criteria,
    isActive: true,
    createdAt: 1,
    lastSyncAt: 1,
    smartPlaylistTrackUris: [],
    ...overrides,
  };
}

function track(overrides: Partial<TrackData> = {}): TrackData {
  return {
    rating: 0,
    energy: 0,
    bpm: 126,
    camelotKey: "8A",
    tagIds: [],
    ...overrides,
  };
}

function savePlaylists(playlists: SmartPlaylistCriteria[]): void {
  mocks.indexed.playlists = playlists;
}

function confirmMembershipBaseline(...playlists: SmartPlaylistCriteria[]): void {
  localStorage.setItem(
    SMART_PLAYLIST_MEMBERSHIP_BASELINES_KEY,
    JSON.stringify(
      playlists.map(({ playlistId, createdAt }) => `${playlistId}:${createdAt}`),
    ),
  );
}

const MATCHING = track({ rating: 5, energy: 6, tagIds: ["house"] });
const RETAGGED = track({ rating: 5, energy: 6, tagIds: ["techno"] });

function library(tracks: Record<string, TrackData>): void {
  mocks.storage.loadAllStrict.mockResolvedValue({ schemaVersion: 1, taxonomy: {}, tracks, playlists: {}, artists: {} });
  mocks.storage.getTracks.mockImplementation(async (uris: string[]) => new Map(uris.flatMap((uri) => tracks[uri] ? [[uri, tracks[uri]]] : [])));
}

describe("Smart Playlists follow songs tagged on a phone", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.indexed.playlists = [];
    mocks.indexed.getAllSmartPlaylists.mockImplementation(async () => mocks.indexed.playlists);
    mocks.indexed.saveSmartPlaylists.mockImplementation(async (playlists) => {
      mocks.indexed.playlists = typeof playlists === "function" ? playlists(mocks.indexed.playlists) : playlists;
      return true;
    });
    mocks.indexed.getRecordingGroupTracksStrict.mockImplementation(async (groups: string[]) => {
      const { tracks } = await mocks.storage.loadAllStrict();
      return Object.fromEntries(Object.entries(tracks as Record<string, TrackData>).filter(([, data]) => groups.includes(data.recordingGroupId ?? "")));
    });
    mocks.indexed.getSmartPlaylistSyncState.mockImplementation(async () => ({
      tracks: (await mocks.storage.loadAllStrict.getMockImplementation()?.())?.tracks ?? {}, playlists: mocks.indexed.playlists,
    }));
    mocks.storage.isReady.mockReturnValue(true);
    mocks.storage.getTracks.mockResolvedValue(new Map());
    mocks.storage.getTaxonomy.mockResolvedValue({});
    // Changes each song from the saved library, like the real storage.
    mocks.indexed.patchTracks.mockImplementation(async (changes: Record<string, (current: TrackData | null) => TrackData | null | undefined>, options) => {
      options?.smartPlaylists?.prepare(mocks.indexed.playlists);
      const { tracks } = await mocks.storage.loadAllStrict();
      const saved: Record<string, TrackData | null> = {};
      for (const [uri, change] of Object.entries(changes)) {
        const next = change(tracks[uri] ? { ...tracks[uri] } : null);
        if (next === undefined) continue;
        saved[uri] = next;
        if (next) tracks[uri] = next;
        else delete tracks[uri];
      }
      if (options?.smartPlaylists) mocks.indexed.playlists = options.smartPlaylists.update(mocks.indexed.playlists);
      return saved;
    });
    mocks.storage.loadAllStrict.mockResolvedValue({
      schemaVersion: 1,
      taxonomy: {},
      tracks: {},
      playlists: {},
      artists: {},
    });
    // Model batch results using the existing per-song outcome fixtures.
    mocks.spotifyApi.updatePlaylistTracks.mockImplementation(async (id, additions, removals) => {
      const added: string[] = [], removed: string[] = [], alreadyPresent: string[] = [];
      for (const uri of removals) {
        if (!await mocks.spotifyApi.removeTrackFromPlaylist(uri, id)) return { added, removed, alreadyPresent, success: false };
        removed.push(uri);
      }
      for (const uri of additions) {
        const result = await mocks.spotifyApi.addTrackToSpotifyPlaylist(uri, id);
        if (!result.success) return { added, removed, alreadyPresent, success: false };
        (result.wasAdded ? added : alreadyPresent).push(uri);
      }
      return { added, removed, alreadyPresent, success: true };
    });
    mocks.spotifyApi.getAllTrackUrisInPlaylistStrict.mockResolvedValue([]);
    mocks.spotifyApi.getTrackUrisForBackgroundSync.mockImplementation((id, options) => mocks.spotifyApi.getAllTrackUrisInPlaylistStrict(id, 0, options));
    mocks.spotifyApi.removeTrackFromPlaylist.mockResolvedValue(true);
    mocks.spotifyApi.addTrackToSpotifyPlaylist.mockResolvedValue({
      success: true,
      wasAdded: true,
    });
    mocks.spotifyApi.fetchAudioFeatures.mockResolvedValue({
      bpm: 126,
      camelotKey: "8A",
    });
    mocks.spotify.getTrack.mockResolvedValue({
      name: "Track",
      artists: "Artist",
    });
    mocks.isLocalPersistencePaused.mockReturnValue(false);
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
  });
  
  afterEach(() => { vi.restoreAllMocks(); });

  it("removes a song retagged elsewhere from a playlist taken from Community, without Spotify's window in focus", async () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const uri = "spotify:track:tagged-on-phone";
    // Taken from Community's list: the Spotify playlist already holds the song, Tagify has no record yet.
    const fromCommunity = playlist({ smartPlaylistTrackUris: [], lastSyncAt: 0 });
    savePlaylists([fromCommunity]);
    mocks.spotifyApi.getAllTrackUrisInPlaylistStrict.mockResolvedValue([uri]);
    library({ [uri]: RETAGGED });
    const service = new SmartPlaylistSyncService();

    await service.syncTracks({ [uri]: RETAGGED });
    expect(mocks.spotifyApi.removeTrackFromPlaylist).not.toHaveBeenCalled();

    await service.confirmMissingBaselines();

    expect(mocks.spotifyApi.removeTrackFromPlaylist).toHaveBeenCalledWith(uri, fromCommunity.playlistId);
    expect(mocks.indexed.playlists[0].smartPlaylistTrackUris).toEqual([]);
    expect(JSON.parse(localStorage.getItem(SMART_PLAYLIST_MEMBERSHIP_BASELINES_KEY) ?? "[]")).toEqual([`${fromCommunity.playlistId}:${fromCommunity.createdAt}`]);
  });

  it("adds a song tagged elsewhere to a playlist taken from Community, then records its membership", async () => {
    const uri = "spotify:track:new-on-phone";
    savePlaylists([playlist({ smartPlaylistTrackUris: [], lastSyncAt: 0 })]);
    library({ [uri]: MATCHING });
    const service = new SmartPlaylistSyncService();

    await service.syncTracks({ [uri]: MATCHING });
    expect(mocks.spotifyApi.addTrackToSpotifyPlaylist).toHaveBeenCalledWith(uri, "playlist-1");

    mocks.spotifyApi.getAllTrackUrisInPlaylistStrict.mockResolvedValue([uri]);
    await service.confirmMissingBaselines();
    expect(mocks.spotifyApi.removeTrackFromPlaylist).not.toHaveBeenCalled();
    expect(mocks.indexed.playlists[0].smartPlaylistTrackUris).toEqual([uri]);
  });

  it("leaves playlists with a confirmed membership alone", async () => {
    const confirmed = playlist({ smartPlaylistTrackUris: ["spotify:track:member"] });
    savePlaylists([confirmed]); confirmMembershipBaseline(confirmed);
    await new SmartPlaylistSyncService().confirmMissingBaselines();
    expect(mocks.spotifyApi.getAllTrackUrisInPlaylistStrict).not.toHaveBeenCalled();
  });

  it("applies changes that arrived while a restore paused local saves once saves resume", async () => {
    const joining = "spotify:track:joins-after-restore";
    const leaving = "spotify:track:leaves-after-restore";
    const p = playlist({ smartPlaylistTrackUris: [leaving] });
    savePlaylists([p]); confirmMembershipBaseline(p);
    library({ [joining]: MATCHING, [leaving]: RETAGGED });
    const service = new SmartPlaylistSyncService();

    mocks.isLocalPersistencePaused.mockReturnValue(true);
    await service.syncTracks({ [joining]: MATCHING });
    await service.syncTracks({ [leaving]: RETAGGED });
    window.dispatchEvent(new CustomEvent("tagify:localPersistence", { detail: { paused: true } }));
    await service.reconcilePlaylist("playlist-1").catch(() => undefined);
    expect(mocks.spotifyApi.updatePlaylistTracks).not.toHaveBeenCalled();

    mocks.isLocalPersistencePaused.mockReturnValue(false);
    window.dispatchEvent(new CustomEvent("tagify:localPersistence", { detail: { paused: false } }));
    await vi.waitFor(() => expect(mocks.indexed.playlists[0].smartPlaylistTrackUris).toEqual([joining]));

    expect(mocks.spotifyApi.updatePlaylistTracks).toHaveBeenCalledTimes(1);
    expect(mocks.spotifyApi.updatePlaylistTracks.mock.calls[0].slice(1, 3)).toEqual([[joining], [leaving]]);
  });
});

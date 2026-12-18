import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { resetMetadataBackfillSessionForTests, runMetadataBackfill, useMetadataBackfill } from "@/features/metadata-backfill/hooks/useMetadataBackfill";
import { TagDataStructure } from "@/types/tagData";
import { spotifyBackgroundPolicy } from "@/services/SpotifyBackgroundPolicy";
import { createEmptyTaxonomy, TAG_DATA_SCHEMA_VERSION } from "@/utils/tagTaxonomy";

const {
  mockStorageService,
  mockSpotifyService,
  mockSpotifyApiService,
  mockAudioFeaturesService,
} =
  vi.hoisted(() => ({
    mockStorageService: {
      isReady: vi.fn(),
      initialize: vi.fn(),
      loadAll: vi.fn(),
      saveTracks: vi.fn(),
      savePlaylists: vi.fn(),
      saveArtists: vi.fn(),
    },
    mockSpotifyService: {
      getTrack: vi.fn(),
    },
    mockAudioFeaturesService: {
      getAudioFeaturesFromUri: vi.fn(),
    },
    mockSpotifyApiService: {
      getPlaylistMetadata: vi.fn(),
      getArtistMetadata: vi.fn(),
    },
  }));

vi.mock("@/services/storage", () => ({
  storageService: mockStorageService,
}));

vi.mock("@/services/SpotifyService", () => ({
  spotifyService: mockSpotifyService,
}));

vi.mock("@/services/AudioFeaturesService", () => ({
  audioFeaturesService: mockAudioFeaturesService,
}));

vi.mock("@/services/SpotifyApiService", () => ({
  spotifyApiService: mockSpotifyApiService,
}));

describe("runMetadataBackfill", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMetadataBackfillSessionForTests();

    mockStorageService.isReady.mockReturnValue(true);
    mockStorageService.initialize.mockResolvedValue({ status: "ready" });
    mockStorageService.saveTracks.mockResolvedValue(true);
    mockStorageService.savePlaylists.mockResolvedValue(true);
    mockStorageService.saveArtists.mockResolvedValue(true);
  });

  it("doesn't read the library when every lookup allowance is used up", async () => {
    const capacity = vi.spyOn(spotifyBackgroundPolicy, "hasCapacity").mockReturnValue(false);
    try {
      await expect(runMetadataBackfill()).resolves.toBe(0);
      await expect(runMetadataBackfill({ maxTracksPerRun: 0 })).resolves.toBe(0);
      expect(mockStorageService.loadAll).not.toHaveBeenCalled();
      expect(capacity).toHaveBeenCalledWith("backfill-tracks", 50);
      expect(capacity).toHaveBeenCalledWith("backfill-playlists", 20);
      expect(capacity).toHaveBeenCalledWith("backfill-artists", 20);
    } finally { capacity.mockRestore(); }
  });

  it("still reads the library while any allowance is left", async () => {
    const capacity = vi.spyOn(spotifyBackgroundPolicy, "hasCapacity").mockImplementation((feature) => feature === "backfill-artists");
    mockStorageService.loadAll.mockResolvedValue({ schemaVersion: TAG_DATA_SCHEMA_VERSION, taxonomy: createEmptyTaxonomy(), tracks: {}, playlists: {}, artists: {} });
    try {
      await expect(runMetadataBackfill()).resolves.toBe(0);
      expect(mockStorageService.loadAll).toHaveBeenCalledTimes(1);
    } finally { capacity.mockRestore(); }
  });

  it("uses the library it is given instead of reading it again, and leaves that copy unchanged", async () => {
    const library: TagDataStructure = {
      schemaVersion: TAG_DATA_SCHEMA_VERSION, taxonomy: createEmptyTaxonomy(), playlists: {}, artists: {},
      tracks: { "spotify:track:abc": { rating: 4, energy: 0, bpm: null, tagIds: [], dateModified: 5 } },
    };
    const before = JSON.stringify(library);
    mockSpotifyService.getTrack.mockResolvedValue({ name: "Named", artists: "Artist" });

    await runMetadataBackfill({ batchDelayMs: 0, library });

    expect(mockStorageService.loadAll).not.toHaveBeenCalled();
    expect(mockSpotifyService.getTrack).toHaveBeenCalledWith("spotify:track:abc", undefined, "background", "metadata-backfill");
    expect(mockStorageService.saveTracks).toHaveBeenCalledWith(expect.any(Map), library.tracks, { keepConcurrentChanges: true });
    expect(JSON.stringify(library)).toBe(before);
  });

  it("repairs placeholder metadata for tagged playlists, albums, and artists", async () => {
    const tagData: TagDataStructure = {
      schemaVersion: TAG_DATA_SCHEMA_VERSION,
      taxonomy: createEmptyTaxonomy(),
      tracks: {},
      playlists: {
        "spotify:playlist:playlist-1": {
          rating: 0,
          energy: 0,
          tagIds: ["tag_house"],
          name: "Unknown Playlist",
          trackCount: null,
        },
        "spotify:album:album-1": {
          rating: 4,
          energy: 0,
          tagIds: [],
          name: "Unknown Album",
          imageUrl: null,
        },
      },
      artists: {
        "spotify:artist:artist-1": {
          rating: 0,
          energy: 6,
          tagIds: [],
          name: "Unknown Artist",
          imageUrl: null,
        },
      },
    };

    mockStorageService.loadAll.mockResolvedValue(tagData);
    mockSpotifyApiService.getPlaylistMetadata.mockImplementation((uri: string) =>
      Promise.resolve({
        uri,
        name: uri.includes(":album:") ? "Recovered Album" : "Recovered Playlist",
        ownerName: "Recovered Owner",
        imageUrl: "https://example.com/cover.jpg",
        description: null,
        trackCount: 12,
        snapshotId: null,
      }),
    );
    mockSpotifyApiService.getArtistMetadata.mockResolvedValue({
      uri: "spotify:artist:artist-1",
      name: "Recovered Artist",
      imageUrl: "https://example.com/artist.jpg",
      followerCount: 100,
      genres: ["house"],
    });

    await expect(runMetadataBackfill()).resolves.toBe(3);

    expect(mockStorageService.savePlaylists).toHaveBeenCalledTimes(2);
    const savedPlaylists = new Map(mockStorageService.savePlaylists.mock.calls.flatMap(call => [...call[0]])) as Map<
      string,
      TagDataStructure["playlists"][string]
    >;
    expect(savedPlaylists.get("spotify:playlist:playlist-1")?.name).toBe(
      "Recovered Playlist",
    );
    expect(savedPlaylists.get("spotify:album:album-1")?.name).toBe(
      "Recovered Album",
    );

    expect(mockStorageService.saveArtists).toHaveBeenCalledTimes(1);
    const savedArtists = mockStorageService.saveArtists.mock.calls[0][0] as Map<
      string,
      TagDataStructure["artists"][string]
    >;
    expect(savedArtists.get("spotify:artist:artist-1")?.name).toBe(
      "Recovered Artist",
    );
  });

  it("increments attempts when audio features are still missing", async () => {
    const tagData: TagDataStructure = {
      schemaVersion: TAG_DATA_SCHEMA_VERSION,
      taxonomy: createEmptyTaxonomy(),
      tracks: {
        "spotify:track:abc": {
          rating: 5,
          energy: 4,
          bpm: null,
          camelotKey: null,
          tagIds: ["tag_house"],
          albumUri: "spotify:album:test",
          albumName: "Album",
          albumImageUrl: "https://example.com/cover.jpg",
          name: "Existing Name",
          artists: "Existing Artist",
        },
      },
      playlists: {},
      artists: {},
    };

    mockStorageService.loadAll.mockResolvedValue(tagData);
    mockAudioFeaturesService.getAudioFeaturesFromUri.mockResolvedValue(null);

    const updatedCount = await runMetadataBackfill();

    expect(updatedCount).toBe(1);
    expect(mockSpotifyService.getTrack).not.toHaveBeenCalled();
    expect(mockAudioFeaturesService.getAudioFeaturesFromUri).toHaveBeenCalledWith(
      "spotify:track:abc", { priority: "background", feature: "metadata-backfill" },
    );
    expect(mockStorageService.saveTracks).toHaveBeenCalledTimes(1);

    const savedTracks = mockStorageService.saveTracks.mock.calls[0][0] as Map<
      string,
      TagDataStructure["tracks"][string]
    >;

    expect(savedTracks.get("spotify:track:abc")?.backfillAttempts).toBe(1);
  });

  it("retries tracks that reached max attempts before the current audio endpoint", async () => {
    const tagData: TagDataStructure = {
      schemaVersion: TAG_DATA_SCHEMA_VERSION,
      taxonomy: createEmptyTaxonomy(),
      tracks: {
        "spotify:track:max-attempts": {
          rating: 5,
          energy: 4,
          bpm: null,
          camelotKey: null,
          tagIds: ["tag_house"],
          name: "Existing Name",
          artists: "Existing Artist",
          backfillAttempts: 3,
          dateCreated: 100,
          dateModified: 200,
        },
      },
      playlists: {},
      artists: {},
    };

    mockStorageService.loadAll.mockResolvedValue(tagData);
    mockAudioFeaturesService.getAudioFeaturesFromUri.mockResolvedValue({
      bpm: 124,
      key: "G",
      mode: 1,
      camelotKey: "9B",
    });

    const updatedCount = await runMetadataBackfill();

    expect(updatedCount).toBe(1);
    expect(mockAudioFeaturesService.getAudioFeaturesFromUri).toHaveBeenCalledWith(
      "spotify:track:max-attempts", { priority: "background", feature: "metadata-backfill" },
    );

    const savedTracks = mockStorageService.saveTracks.mock.calls[0][0] as Map<
      string,
      TagDataStructure["tracks"][string]
    >;

    expect(savedTracks.get("spotify:track:max-attempts")).toMatchObject({
      bpm: 124,
      camelotKey: "9B",
      dateCreated: 100,
      dateModified: 200,
    });
    expect(savedTracks.get("spotify:track:max-attempts")?.backfillAttempts).toBeUndefined();
    expect(
      savedTracks.get("spotify:track:max-attempts")?.audioFeaturesBackfillRevision,
    ).toBeUndefined();
  });

  it("skips tracks that reached max attempts with the current audio endpoint", async () => {
    const tagData: TagDataStructure = {
      schemaVersion: TAG_DATA_SCHEMA_VERSION,
      taxonomy: createEmptyTaxonomy(),
      tracks: {
        "spotify:track:max-current-attempts": {
          rating: 5,
          energy: 4,
          bpm: null,
          camelotKey: null,
          tagIds: ["tag_house"],
          albumUri: "spotify:album:test",
          albumName: "Album",
          albumImageUrl: "https://example.com/cover.jpg",
          name: "Existing Name",
          artists: "Existing Artist",
          backfillAttempts: 3,
          audioFeaturesBackfillRevision: "spotify-client-audio-analysis-v1",
        },
      },
      playlists: {},
      artists: {},
    };

    mockStorageService.loadAll.mockResolvedValue(tagData);

    const updatedCount = await runMetadataBackfill();

    expect(updatedCount).toBe(0);
    expect(mockAudioFeaturesService.getAudioFeaturesFromUri).not.toHaveBeenCalled();
    expect(mockStorageService.saveTracks).not.toHaveBeenCalled();
  });

  it("runs again after a confirmed remote snapshot is applied", async () => {
    const emptyData: TagDataStructure = {
      schemaVersion: TAG_DATA_SCHEMA_VERSION,
      taxonomy: createEmptyTaxonomy(),
      tracks: {},
      playlists: {},
      artists: {},
    };
    const recoveredData: TagDataStructure = {
      ...emptyData,
      tracks: {
        "spotify:track:restored": {
          rating: 5,
          energy: 4,
          bpm: 124,
          camelotKey: "8A",
          tagIds: ["tag_house"],
        },
      },
    };
    mockStorageService.loadAll
      .mockResolvedValueOnce(emptyData)
      .mockResolvedValue(recoveredData);
    mockSpotifyService.getTrack.mockResolvedValue({
      name: "Recovered Track",
      artists: "Recovered Artist",
    });
    const onComplete = vi.fn();

    renderHook(() => useMetadataBackfill({ enabled: true, onComplete }));
    await waitFor(() => expect(mockStorageService.loadAll).toHaveBeenCalledTimes(1));

    window.dispatchEvent(new CustomEvent("tagify:dataUpdated", {
      detail: { type: "sync", origin: "remote" },
    }));

    await waitFor(() => {
      expect(mockSpotifyService.getTrack).toHaveBeenCalledWith(
        "spotify:track:restored", undefined, "background", "metadata-backfill",
      );
      expect(onComplete).toHaveBeenCalled();
    });
  });
  it("limits album recovery to 50 tracks and preserves Last Updated dates", async () => {
    const tracks = Object.fromEntries(Array.from({ length: 120 }, (_, index) => [
      `spotify:track:album-${index}`,
      { name: "Song", artists: "Artist", rating: 4, energy: 5, bpm: 120, camelotKey: "8A", tagIds: [], dateModified: 123, backfillAttempts: 3 },
    ]));
    mockStorageService.loadAll.mockResolvedValue({ schemaVersion: TAG_DATA_SCHEMA_VERSION, taxonomy: createEmptyTaxonomy(), tracks, playlists: {}, artists: {} });
    mockSpotifyService.getTrack.mockResolvedValue({ name: "Song", artists: "Artist", albumUri: "spotify:album:test", albumName: "Album", albumImageUrl: "https://example.com/cover.jpg" });
    const onProgress = vi.fn();
    await runMetadataBackfill({ batchDelayMs: 0, onProgress });
    expect(mockSpotifyService.getTrack).toHaveBeenCalledTimes(50);
    expect(mockStorageService.saveTracks).toHaveBeenCalledTimes(50);
    for (const [saved] of mockStorageService.saveTracks.mock.calls) {
      for (const track of saved.values()) {
        expect(track.dateModified).toBe(123);
        expect(track.albumUri).toBe("spotify:album:test");
      }
    }
    expect(onProgress).toHaveBeenLastCalledWith({ processed: 50, total: 50, updated: 50, remaining: 70 });
  });

  it("holds its budget across repeated scans of a 50,000-song library", async () => {
    const tracks = Object.fromEntries(Array.from({ length: 50_000 }, (_, index) => [`spotify:track:scale-${index}`,
      { rating: 4, energy: 0, tagIds: [], bpm: 120, camelotKey: "8A", dateModified: 123 }]));
    const artists = Object.fromEntries(Array.from({ length: 120 }, (_, index) => [`spotify:artist:${index}`, { rating: 4, energy: 0, tagIds: [], name: "Unknown Artist" }]));
    const playlists = Object.fromEntries(Array.from({ length: 120 }, (_, index) => [`spotify:playlist:${index}`, { rating: 4, energy: 0, tagIds: [], name: "Unknown Playlist" }]));
    mockStorageService.loadAll.mockResolvedValue({ tracks, artists, playlists });
    mockSpotifyService.getTrack.mockResolvedValue(null);
    mockSpotifyApiService.getPlaylistMetadata.mockResolvedValue(null);
    mockSpotifyApiService.getArtistMetadata.mockResolvedValue(null);
    await runMetadataBackfill({ batchDelayMs: 0 });
    await runMetadataBackfill({ batchDelayMs: 0 });
    expect(mockSpotifyService.getTrack).toHaveBeenCalledTimes(50);
    expect(mockSpotifyApiService.getPlaylistMetadata).toHaveBeenCalledTimes(20);
    expect(mockSpotifyApiService.getArtistMetadata).toHaveBeenCalledTimes(20);
  });
  it("counts failed album attempts without changing Last Updated", async () => {
    mockStorageService.loadAll.mockResolvedValue({ tracks: { "spotify:track:failed": { rating: 4, energy: 0, tagIds: [], bpm: 120, camelotKey: "8A", dateModified: 123 } }, artists: {}, playlists: {} });
    mockSpotifyService.getTrack.mockRejectedValue(new Error("offline"));
    await runMetadataBackfill({ batchDelayMs: 0 });
    expect(mockStorageService.saveTracks.mock.calls[0][0].get("spotify:track:failed")).toMatchObject({ albumBackfillAttempts: 1, dateModified: 123 });
  });

  // #1951: an album tagged on Community arrives with no name. Twenty saved
  // albums Spotify can't name came first by ID and took every lookup at each
  // start, so the new one stayed "Unknown Album".
  it("names a newly synced album ahead of albums Spotify couldn't name before", async () => {
    const unnamable = Object.fromEntries(Array.from({ length: 20 }, (_, index) => [
      `spotify:album:0gone${String(index).padStart(2, "0")}`,
      { rating: 0, energy: 0, tagIds: ["tag_pop"], backfillAttempts: 1, dateModified: 50 },
    ]));
    const synced = "spotify:album:53Rf76kJAhJNtyrxLgKTRa";
    const playlists = { ...unnamable, [synced]: { rating: 0, energy: 0, tagIds: ["tag_pop"], dateModified: 60 } };
    mockStorageService.loadAll.mockResolvedValue({ tracks: {}, artists: {}, playlists });
    mockSpotifyApiService.getPlaylistMetadata.mockImplementation((uri: string) => Promise.resolve(uri === synced
      ? { uri, name: "What Are The Chances", ownerName: "Ivy Lambert", imageUrl: "https://example.com/odds.jpg", description: null, trackCount: 12, snapshotId: null }
      : null));

    await expect(runMetadataBackfill({ batchDelayMs: 0 })).resolves.toBe(1);

    expect(mockSpotifyApiService.getPlaylistMetadata).toHaveBeenCalledTimes(20);
    expect(mockSpotifyApiService.getPlaylistMetadata.mock.calls[0][0]).toBe(synced);
    const saved = new Map(mockStorageService.savePlaylists.mock.calls.flatMap(call => [...call[0]])) as Map<string, TagDataStructure["playlists"][string]>;
    expect(saved.get(synced)).toMatchObject({ name: "What Are The Chances", ownerName: "Ivy Lambert", dateModified: 60 });
    expect(saved.get(synced)).not.toHaveProperty("backfillAttempts");
    expect(saved.get("spotify:album:0gone00")).toMatchObject({ backfillAttempts: 2, dateModified: 50 });
    expect(saved.get("spotify:album:0gone00")).not.toHaveProperty("name");
  });

  it("stops asking Spotify for a name after three empty answers, and clears the count once one comes", async () => {
    const playlists = {
      "spotify:playlist:last-try": { rating: 3, energy: 0, tagIds: [], name: "Unknown Playlist", backfillAttempts: 2, dateModified: 70 },
      "spotify:playlist:given-up": { rating: 3, energy: 0, tagIds: [], backfillAttempts: 3, dateModified: 70 },
      "spotify:album:found-now": { rating: 3, energy: 0, tagIds: [], backfillAttempts: 2, dateModified: 70 },
    };
    const artists = {
      "spotify:artist:gone": { rating: 2, energy: 0, tagIds: [], name: "Unknown Artist", dateModified: 80 },
      "spotify:artist:given-up": { rating: 2, energy: 0, tagIds: [], backfillAttempts: 3 },
    };
    mockStorageService.loadAll.mockResolvedValue({ tracks: {}, artists, playlists });
    mockSpotifyApiService.getPlaylistMetadata.mockImplementation((uri: string) => uri === "spotify:album:found-now"
      ? Promise.resolve({ uri, name: "Found", ownerName: null, imageUrl: null, description: null, trackCount: null, snapshotId: null })
      : Promise.reject(new Error("not found")));
    mockSpotifyApiService.getArtistMetadata.mockResolvedValue(null);

    await runMetadataBackfill({ batchDelayMs: 0 });

    expect(mockSpotifyApiService.getPlaylistMetadata.mock.calls.map(([uri]) => uri).sort()).toEqual(["spotify:album:found-now", "spotify:playlist:last-try"]);
    expect(mockSpotifyApiService.getArtistMetadata.mock.calls.map(([uri]) => uri)).toEqual(["spotify:artist:gone"]);
    const saved = new Map(mockStorageService.savePlaylists.mock.calls.flatMap(call => [...call[0]])) as Map<string, TagDataStructure["playlists"][string]>;
    expect(saved.get("spotify:playlist:last-try")).toMatchObject({ backfillAttempts: 3, dateModified: 70, name: "Unknown Playlist" });
    expect(saved.get("spotify:album:found-now")).toMatchObject({ name: "Found", dateModified: 70 });
    expect(saved.get("spotify:album:found-now")).not.toHaveProperty("backfillAttempts");
    expect(mockStorageService.saveArtists.mock.calls[0][0].get("spotify:artist:gone")).toMatchObject({ backfillAttempts: 1, dateModified: 80 });
  });

});

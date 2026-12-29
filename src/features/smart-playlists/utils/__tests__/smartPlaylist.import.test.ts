import { describe, expect, it } from "vitest";
import { SmartPlaylistCriteria } from "@/features/smart-playlists/model/smartPlaylist.types";
import { mergeImportedSmartPlaylists, parsePersonalSmartPlaylistBackup, prepareSmartPlaylistImport } from "../smartPlaylist.import";

function importedPlaylist(
  overrides: Partial<SmartPlaylistCriteria> = {},
): SmartPlaylistCriteria {
  return {
    playlistId: "old-4-star-id",
    playlistName: "4★",
    criteria: {
      includeTagClauses: [],
      clauseConnectors: [],
      ratingFilters: [4],
      energyMinFilter: null,
      energyMaxFilter: null,
      bpmMinFilter: null,
      bpmMaxFilter: null,
    },
    isActive: true,
    createdAt: 1,
    lastSyncAt: 2,
    smartPlaylistTrackUris: ["spotify:track:stale"],
    ...overrides,
  };
}

describe("prepareSmartPlaylistImport", () => {
  it("leaves one that is already saved the same way alone, even if its Spotify playlist was renamed or is gone", () => {
    const gone = importedPlaylist({ id: "gone", playlistId: "gone-id", playlistName: "Gone" });
    const renamed = importedPlaylist({ id: "renamed", playlistId: "renamed-id", playlistName: "Old name" });
    const edited = importedPlaylist({ id: "edited", playlistId: "edited-id", playlistName: "Edited" });
    const saved = [{ ...gone, lastSyncAt: 99 }, renamed, { ...edited, isActive: false }];
    const result = prepareSmartPlaylistImport([gone, renamed, edited], [{ playlistId: "renamed-id", playlistName: "New name" }], { keepSavedMembership: true, saved });

    expect(result.playlists[0]).toEqual(gone);
    expect(result.playlists[1]).toEqual(renamed);
    expect(result.playlists[2]).toMatchObject({ playlistId: "", isActive: false });
  });

  it("relinks a stale ID to the unique current playlist with the same name", () => {
    const result = prepareSmartPlaylistImport(
      [importedPlaylist()],
      [{ playlistId: "current-4-star-id", playlistName: "4★" }],
    );

    expect(result).toMatchObject({ relinkedCount: 1, unresolvedCount: 0 });
    expect(result.playlists[0]).toMatchObject({
      playlistId: "current-4-star-id",
      playlistName: "4★",
      isActive: true,
      lastSyncAt: 0,
      smartPlaylistTrackUris: [],
    });
  });

  it("keeps an unresolved definition but disables it instead of deleting it", () => {
    const result = prepareSmartPlaylistImport([importedPlaylist()], []);

    expect(result).toMatchObject({ relinkedCount: 0, unresolvedCount: 1 });
    expect(result.playlists).toHaveLength(1);
    expect(result.playlists[0]).toMatchObject({
      playlistId: "",
      isActive: false,
      smartPlaylistTrackUris: [],
    });
  });

  it("does not guess when multiple current playlists share the imported name", () => {
    const result = prepareSmartPlaylistImport(
      [importedPlaylist()],
      [
        { playlistId: "first", playlistName: "4★" },
        { playlistId: "second", playlistName: "4★" },
      ],
    );

    expect(result.unresolvedCount).toBe(1);
    expect(result.playlists[0].playlistId).toBe("");
    expect(result.playlists[0].isActive).toBe(false);
  });

  it("preserves an exact current ID while clearing device-local membership", () => {
    const result = prepareSmartPlaylistImport(
      [importedPlaylist({ playlistId: "current", playlistName: "Old name" })],
      [{ playlistId: "current", playlistName: "Current name" }],
    );

    expect(result.relinkedCount).toBe(0);
    expect(result.playlists[0]).toMatchObject({
      playlistId: "current",
      playlistName: "Current name",
      lastSyncAt: 0,
      smartPlaylistTrackUris: [],
    });
  });
});

describe("mergeImportedSmartPlaylists", () => {
  const playlist = (overrides: Partial<SmartPlaylistCriteria>): SmartPlaylistCriteria => ({
    playlistId: "", playlistName: "Playlist", isActive: false, createdAt: 1, lastSyncAt: 0, smartPlaylistTrackUris: [],
    criteria: { includeTagClauses: [], clauseConnectors: [], ratingFilters: [], energyMinFilter: null, energyMaxFilter: null, bpmMinFilter: null, bpmMaxFilter: null },
    ...overrides,
  });

  it("keeps existing Smart Playlists that a file does not mention", () => {
    const kept = playlist({ id: "keep", playlistName: "Keep me" });
    const replaced = playlist({ id: "same", playlistName: "Old rule" });
    const unbound = playlist({ playlistName: "Unbound" });
    const merged = mergeImportedSmartPlaylists(
      [kept, replaced, unbound],
      [playlist({ id: "same", playlistName: "New rule" }), playlist({ playlistId: "37i9dQZF1DXcBWIGoYBM5M", playlistName: "Added" })],
    );
    expect(merged.map((item) => item.playlistName)).toEqual(["Keep me", "Unbound", "New rule", "Added"]);
  });
});


describe("personal backup compatibility", () => {
  it("accepts old playlist arrays and current personal backups while retaining disabled sync", () => {
    const original = importedPlaylist({ isActive: false });
    expect(parsePersonalSmartPlaylistBackup([original])?.[0]).toMatchObject({ playlistId: original.playlistId, isActive: false });
    expect(parsePersonalSmartPlaylistBackup({ format: "tagify-smart-playlist-backup", version: 1, playlists: [original] })?.[0]).toMatchObject(original);
  });
  it("keeps shared files separate and rejects partial personal backups without dropping rules", () => {
    expect(parsePersonalSmartPlaylistBackup({ format: "tagify-smart-playlist-recipes" })).toBeNull();
    expect(() => parsePersonalSmartPlaylistBackup([importedPlaylist(), { playlistName: "Broken" }])).toThrow();
    expect(() => parsePersonalSmartPlaylistBackup([{ ...importedPlaylist(), criteria: { ...importedPlaylist().criteria, includeTagClauses: "broken" } }])).toThrow("filters");
    expect(() => parsePersonalSmartPlaylistBackup({ format: "tagify-smart-playlist-backup", version: 2, playlists: [] })).toThrow("newer Tagify");
  });
  it("replaces the saved rule for a reconnected Spotify playlist instead of duplicating its tracking", () => {
    const previous = importedPlaylist({ id: "newer-id", playlistId: "same-spotify" });
    const restored = importedPlaylist({ id: "older-id", playlistId: "same-spotify", isActive: false });
    expect(mergeImportedSmartPlaylists([previous], [restored])).toEqual([restored]);
    expect(mergeImportedSmartPlaylists([], [previous, restored])).toEqual([restored]);
  });
});

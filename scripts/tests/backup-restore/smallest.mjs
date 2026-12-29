// The smallest backup worth losing: one manually edited song, one tag, one private note, one known time.
export const SONG = "spotify:track:4dri11Song000000000001";
export const NOTE = "Drill note: mix in at 1:04. Ünïcode ✓";
export const CREATED = 1_700_000_000_000;
export const MODIFIED = 1_712_345_678_901;

export const smallestLibrary = () => ({
  schemaVersion: 9,
  taxonomy: {
    categoryOrder: ["cat_drill"],
    categoriesById: { cat_drill: { id: "cat_drill", name: "Mood", subcategoryIds: ["sub_drill"], childIds: ["sub_drill"] } },
    foldersById: { sub_drill: { id: "sub_drill", name: "Night", parentId: "cat_drill", categoryId: "cat_drill", tagIds: ["tag_drill"], childIds: ["tag_drill"] } },
    childrenByParentId: { cat_drill: ["sub_drill"], sub_drill: ["tag_drill"] },
    subcategoriesById: { sub_drill: { id: "sub_drill", name: "Night", parentId: "cat_drill", categoryId: "cat_drill", tagIds: ["tag_drill"], childIds: ["tag_drill"] } },
    tagsById: { tag_drill: { id: "tag_drill", name: "Late drive", parentId: "sub_drill", subcategoryId: "sub_drill", accentId: "blue", createdAt: CREATED } },
  },
  tracks: {
    [SONG]: { rating: 4, energy: 7, bpm: 121, camelotKey: "8A", tagIds: ["tag_drill"], dateCreated: CREATED, dateModified: MODIFIED,
      name: "Paper Lantern Drill", artists: "The Invented Few", albumName: "Rehearsal", albumUri: "spotify:album:4dri11Album0000000001",
      albumImageUrl: "https://i.scdn.co/image/drill000000000000000000000000000000000001", durationMs: 215_000, releaseDate: "2020-02-02",
      audioFeaturesBackfillRevision: "spotify-client-audio-analysis-v1" },
  },
  playlists: {}, artists: {}, smartPlaylists: [],
});

export const smallestBackup = () => ({
  format: "tagify-backup", envelopeVersion: 2, exportedAt: "2026-12-01T00:00:00.000Z", tagifyVersion: "3.4.3",
  tagData: smallestLibrary(),
  community: { publicationPolicy: null, ownerIdentityMapping: null, installations: [] },
  appState: { preferences: { "tagify:extensionSettings": { enableTracklistEnhancer: false, enablePlaybarEnhancer: true, tracklistDisplayMode: "combined", playbarDisplayMode: "combined" } } },
  privateNotes: { [SONG]: { text: NOTE } },
});

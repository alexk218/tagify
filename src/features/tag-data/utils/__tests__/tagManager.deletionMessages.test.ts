import { describe, expect, it } from "vitest";
import type { SmartPlaylistCriteria } from "@/features/smart-playlists";
import type { ArtistData, PlaylistData, TagTaxonomy, TrackData } from "@/types/tagData";
import {
  buildCategoryDeletionMessage,
  buildFolderDeletionMessage,
  buildSelectedTagsDeletionMessage,
  buildTagDeletionMessage,
  type TagReferenceSources,
} from "../tagManager.deletionMessages";

// Every expected number below is counted by hand from this invented library.
function createTaxonomy(): TagTaxonomy {
  const folder = (id: string, name: string, parentId: string, tagIds: string[], categoryId = parentId) => ({
    id, name, parentId, categoryId, tagIds,
  });
  const tag = (id: string, name: string, parentId: string) => ({ id, name, parentId, subcategoryId: parentId });
  return {
    categoryOrder: ["cat-weather", "cat-fire", "cat-empty"],
    categoriesById: {
      // Holds Fog directly, plus Storm (with Deep storm inside it) and Calm.
      "cat-weather": { id: "cat-weather", name: "Weather", subcategoryIds: ["folder-storm", "folder-calm"] },
      "cat-fire": { id: "cat-fire", name: "Fire", subcategoryIds: ["folder-glow", "folder-unused", "folder-empty"] },
      "cat-empty": { id: "cat-empty", name: "Nothing here", subcategoryIds: [] },
    },
    subcategoriesById: {
      "folder-storm": folder("folder-storm", "Storm", "cat-weather", ["gale", "hail"]),
      "folder-deep": folder("folder-deep", "Deep storm", "folder-storm", ["squall"], "cat-weather"),
      "folder-calm": folder("folder-calm", "Calm", "cat-weather", ["breeze"]),
      "folder-glow": folder("folder-glow", "Glow", "cat-fire", ["ember"]),
      "folder-unused": folder("folder-unused", "Unused", "cat-fire", ["ash", "soot"]),
      "folder-empty": folder("folder-empty", "Empty", "cat-fire", []),
    },
    tagsById: {
      fog: tag("fog", "Fog", "cat-weather"),
      gale: tag("gale", "Gale", "folder-storm"),
      hail: tag("hail", "Hail", "folder-storm"),
      squall: tag("squall", "Squall", "folder-deep"),
      breeze: tag("breeze", "Breeze", "folder-calm"),
      ember: tag("ember", "Ember", "folder-glow"),
      ash: tag("ash", "Ash", "folder-unused"),
      soot: tag("soot", "Soot", "folder-unused"),
    },
    customAccentsById: {},
    colorThemesById: {},
    ungroupedColorIds: [],
  };
}

const track = (...tagIds: string[]): TrackData => ({ rating: 0, energy: 0, bpm: null, tagIds });
const entity = (...tagIds: string[]): PlaylistData & ArtistData => ({ rating: 0, energy: 0, tagIds });
const smartPlaylist = (
  playlistId: string,
  clauses: [included: string[], excluded: string[]][],
): SmartPlaylistCriteria => ({
  playlistId,
  playlistName: `Invented ${playlistId}`,
  isActive: true,
  createdAt: 1,
  lastSyncAt: 1,
  smartPlaylistTrackUris: [],
  criteria: {
    includeTagClauses: clauses.map(([tagIds, excludedTagIds]) => ({ tagIds, excludedTagIds, operator: "AND" })),
    clauseConnectors: clauses.slice(1).map(() => "OR"),
    ratingFilters: [],
    energyMinFilter: null,
    energyMaxFilter: null,
    bpmMinFilter: null,
    bpmMaxFilter: null,
  },
});

const noReferences: TagReferenceSources = {
  tracks: {},
  playlists: {},
  artists: {},
  activeTagFilters: [],
  excludedTagFilters: [],
  smartPlaylists: [],
};

const library: TagReferenceSources = {
  tracks: {
    "track-1": track("gale", "hail"),
    "track-2": track("gale", "squall", "breeze"),
    "track-3": track("fog", "ember"),
    "track-4": track(),
  },
  playlists: {
    "playlist-1": entity("gale"),
    "playlist-2": entity("hail", "breeze", "gale"),
    "playlist-3": entity("ember"),
  },
  artists: {
    "artist-1": entity("squall", "gale"),
    "artist-2": entity("fog"),
  },
  activeTagFilters: ["gale", "breeze", "ember"],
  excludedTagFilters: ["hail", "squall", "gale"],
  smartPlaylists: [
    smartPlaylist("smart-1", [
      [["gale", "hail"], ["squall"]],
      [["gale"], ["breeze"]],
    ]),
    smartPlaylist("smart-2", [[["ember"], ["fog"]]]),
  ],
};

/** The count and its words: "1 tag", but "0 tags" and "2 tags". */
const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

describe("deletion messages", () => {
  it("counts everything inside a category, nested folders' tags included", () => {
    expect(buildCategoryDeletionMessage(createTaxonomy(), "cat-weather", library)).toBe(
      'Delete category "Weather"?\n\n' +
        "This removes 3 folders, 5 tags, and 6 track tag assignments, 4 playlist tag assignments, " +
        "3 artist tag assignments, 5 saved filter references, and 6 smart playlist criteria references.",
    );
  });

  it("counts everything inside a folder, nested folders' tags included", () => {
    expect(buildFolderDeletionMessage(createTaxonomy(), "folder-storm", library)).toBe(
      'Delete folder "Storm"?\n\n' +
        "This removes 3 tags and 4 track tag assignments, 3 playlist tag assignments, " +
        "2 artist tag assignments, 4 saved filter references, and 4 smart playlist criteria references.",
    );
  });

  it("counts one tag across every reference type", () => {
    expect(buildTagDeletionMessage(createTaxonomy(), "gale", library)).toBe(
      'Delete tag "Gale"?\n\n' +
        "This removes 2 track tag assignments, 2 playlist tag assignments, " +
        "1 artist tag assignment, 2 saved filter references, and 2 smart playlist criteria references.",
    );
  });

  it("counts an item once per selected tag it uses", () => {
    // track-2 and playlist-2 use both tags, so each adds two.
    expect(buildSelectedTagsDeletionMessage(createTaxonomy(), ["gale", "breeze"], library)).toBe(
      "Delete 2 tags?\n\n" +
        "This removes 3 track tag assignments, 3 playlist tag assignments, " +
        "1 artist tag assignment, 3 saved filter references, and 3 smart playlist criteria references.",
    );
  });

  it("gives the same message whatever order the tags were selected in", () => {
    expect(buildSelectedTagsDeletionMessage(createTaxonomy(), ["breeze", "gale"], library)).toBe(
      "Delete 2 tags?\n\n" +
        "This removes 3 track tag assignments, 3 playlist tag assignments, " +
        "1 artist tag assignment, 3 saved filter references, and 3 smart playlist criteria references.",
    );
  });

  it("names the tag when only one is selected", () => {
    expect(buildSelectedTagsDeletionMessage(createTaxonomy(), ["fog"], library)).toBe(
      'Delete tag "Fog"?\n\n' +
        "This removes 1 track tag assignment, 0 playlist tag assignments, " +
        "1 artist tag assignment, 0 saved filter references, and 1 smart playlist criteria reference.",
    );
  });

  it("uses the singular word for every count of one", () => {
    const taxonomy = createTaxonomy();
    // Fire keeps one folder with one tag in it, and Ember is used once in each place.
    taxonomy.categoriesById["cat-fire"].subcategoryIds = ["folder-glow"];
    for (const id of ["folder-unused", "folder-empty"]) delete taxonomy.subcategoriesById[id];
    for (const id of ["ash", "soot"]) delete taxonomy.tagsById[id];
    const usedOnce: TagReferenceSources = {
      tracks: { a: track("ember") },
      playlists: { a: entity("ember") },
      artists: { a: entity("ember") },
      activeTagFilters: ["ember"],
      excludedTagFilters: [],
      smartPlaylists: [smartPlaylist("a", [[["ember"], []]])],
    };
    const oneOfEach =
      "1 track tag assignment, 1 playlist tag assignment, 1 artist tag assignment, " +
      "1 saved filter reference, and 1 smart playlist criteria reference.";
    expect(buildCategoryDeletionMessage(taxonomy, "cat-fire", usedOnce)).toBe(
      `Delete category "Fire"?\n\nThis removes 1 folder, 1 tag, and ${oneOfEach}`,
    );
    expect(buildFolderDeletionMessage(taxonomy, "folder-glow", usedOnce)).toBe(
      `Delete folder "Glow"?\n\nThis removes 1 tag and ${oneOfEach}`,
    );
    expect(buildTagDeletionMessage(taxonomy, "ember", usedOnce)).toBe(
      `Delete tag "Ember"?\n\nThis removes ${oneOfEach}`,
    );
    expect(buildSelectedTagsDeletionMessage(taxonomy, ["ember"], usedOnce)).toBe(
      `Delete tag "Ember"?\n\nThis removes ${oneOfEach}`,
    );
  });

  const zeroReferences =
    "0 track tag assignments, 0 playlist tag assignments, 0 artist tag assignments, " +
    "0 saved filter references, and 0 smart playlist criteria references.";

  it("shows zeros when nothing uses the deleted tags", () => {
    const taxonomy = createTaxonomy();
    expect(buildFolderDeletionMessage(taxonomy, "folder-unused", library)).toBe(
      `Delete folder "Unused"?\n\nThis removes 2 tags and ${zeroReferences}`,
    );
    expect(buildFolderDeletionMessage(taxonomy, "folder-empty", library)).toBe(
      `Delete folder "Empty"?\n\nThis removes 0 tags and ${zeroReferences}`,
    );
    expect(buildCategoryDeletionMessage(taxonomy, "cat-empty", library)).toBe(
      `Delete category "Nothing here"?\n\nThis removes 0 folders, 0 tags, and ${zeroReferences}`,
    );
    expect(buildTagDeletionMessage(taxonomy, "ash", library)).toBe(
      `Delete tag "Ash"?\n\nThis removes ${zeroReferences}`,
    );
    expect(buildSelectedTagsDeletionMessage(taxonomy, ["ash", "soot"], library)).toBe(
      `Delete 2 tags?\n\nThis removes ${zeroReferences}`,
    );
  });

  it("shows zeros for an empty library", () => {
    expect(buildTagDeletionMessage(createTaxonomy(), "gale", noReferences)).toBe(
      `Delete tag "Gale"?\n\nThis removes ${zeroReferences}`,
    );
  });

  // `position` is the count's place in the message: tracks, playlists, artists, saved filters,
  // Smart Playlists. `weather`, `storm` and `hail` are the totals for deleting each of those;
  // selecting Gale and Hail gives the same total as Storm.
  const oneSourceOnly: {
    source: string;
    references: Partial<TagReferenceSources>;
    position: number;
    weather: number;
    storm: number;
    hail: number;
  }[] = [
    {
      source: "tracks",
      references: { tracks: { a: track("gale", "hail"), b: track("hail", "fog") } },
      position: 0, weather: 4, storm: 3, hail: 2,
    },
    {
      source: "playlists",
      references: { playlists: { a: entity("gale", "hail"), b: entity("hail", "fog") } },
      position: 1, weather: 4, storm: 3, hail: 2,
    },
    {
      source: "artists",
      references: { artists: { a: entity("gale", "hail"), b: entity("hail", "fog") } },
      position: 2, weather: 4, storm: 3, hail: 2,
    },
    {
      source: "active filters",
      references: { activeTagFilters: ["gale", "fog", "hail"] },
      position: 3, weather: 3, storm: 2, hail: 1,
    },
    {
      source: "excluded filters",
      references: { excludedTagFilters: ["hail", "fog"] },
      position: 3, weather: 2, storm: 1, hail: 1,
    },
    {
      source: "Smart Playlist matches",
      references: { smartPlaylists: [smartPlaylist("a", [[["gale", "hail", "fog"], []]])] },
      position: 4, weather: 3, storm: 2, hail: 1,
    },
    {
      source: "Smart Playlist NOTs",
      references: { smartPlaylists: [smartPlaylist("a", [[["fog"], ["hail"]]])] },
      position: 4, weather: 2, storm: 1, hail: 1,
    },
  ];

  it.each(oneSourceOnly)(
    "puts references from $source in their own count for all four deletions",
    ({ references, position, weather, storm, hail }) => {
      const taxonomy = createTaxonomy();
      const sources = { ...noReferences, ...references };
      const summary = (count: number) => {
        const [tracks, playlists, artists, filters, smartPlaylists] = [0, 1, 2, 3, 4].map(
          (index) => (index === position ? count : 0),
        );
        return (
          `${counted(tracks, "track tag assignment", "track tag assignments")}, ` +
          `${counted(playlists, "playlist tag assignment", "playlist tag assignments")}, ` +
          `${counted(artists, "artist tag assignment", "artist tag assignments")}, ` +
          `${counted(filters, "saved filter reference", "saved filter references")}, and ` +
          `${counted(smartPlaylists, "smart playlist criteria reference", "smart playlist criteria references")}.`
        );
      };

      expect(buildCategoryDeletionMessage(taxonomy, "cat-weather", sources)).toBe(
        `Delete category "Weather"?\n\nThis removes 3 folders, 5 tags, and ${summary(weather)}`,
      );
      expect(buildFolderDeletionMessage(taxonomy, "folder-storm", sources)).toBe(
        `Delete folder "Storm"?\n\nThis removes 3 tags and ${summary(storm)}`,
      );
      expect(buildSelectedTagsDeletionMessage(taxonomy, ["gale", "hail"], sources)).toBe(
        `Delete 2 tags?\n\nThis removes ${summary(storm)}`,
      );
      expect(buildTagDeletionMessage(taxonomy, "hail", sources)).toBe(
        `Delete tag "Hail"?\n\nThis removes ${summary(hail)}`,
      );
    },
  );

  it("counts a repeated tag every time, except inside one Smart Playlist clause", () => {
    const repeated: TagReferenceSources = {
      ...noReferences,
      tracks: { a: track("gale", "gale") },
      activeTagFilters: ["gale", "gale"],
      excludedTagFilters: ["gale"],
      // The first clause repeats Gale in both lanes and counts once; the second clause adds one.
      smartPlaylists: [smartPlaylist("a", [[["gale", "gale"], ["gale"]], [[], ["gale"]]])],
    };
    expect(buildTagDeletionMessage(createTaxonomy(), "gale", repeated)).toBe(
      'Delete tag "Gale"?\n\n' +
        "This removes 2 track tag assignments, 0 playlist tag assignments, " +
        "0 artist tag assignments, 3 saved filter references, and 2 smart playlist criteria references.",
    );
  });

  it("counts filters that name the whole deleted folder or category", () => {
    // Saving removes these "Any Storm" and "No Weather" terms. Deleting Storm keeps "No Weather";
    // deleting Weather takes Storm with it, so both go.
    const groupTerms: TagReferenceSources = {
      ...noReferences,
      activeTagFilters: ["group:folder-storm"],
      excludedTagFilters: ["group:cat-weather"],
      smartPlaylists: [smartPlaylist("a", [[["group:folder-storm"], ["group:cat-weather"]]])],
    };
    const groupReferences = (count: number) =>
      "0 track tag assignments, 0 playlist tag assignments, 0 artist tag assignments, " +
      `${counted(count, "saved filter reference", "saved filter references")}, and ` +
      `${counted(count, "smart playlist criteria reference", "smart playlist criteria references")}.`;
    expect(buildFolderDeletionMessage(createTaxonomy(), "folder-storm", groupTerms)).toBe(
      `Delete folder "Storm"?\n\nThis removes 3 tags and ${groupReferences(1)}`,
    );
    expect(buildCategoryDeletionMessage(createTaxonomy(), "cat-weather", groupTerms)).toBe(
      `Delete category "Weather"?\n\nThis removes 3 folders, 5 tags, and ${groupReferences(2)}`,
    );
  });

  it("leaves a folder's filter terms out when the edit removes no saved tag", () => {
    // "Empty" got its first tag in this unsaved edit. Saving cleans up filters only when a saved
    // tag was removed, so "Any Empty" stays and isn't counted.
    const saved = createTaxonomy();
    const draft = createTaxonomy();
    draft.tagsById.mist = { id: "mist", name: "Mist", parentId: "folder-empty", subcategoryId: "folder-empty" };
    draft.subcategoriesById["folder-empty"].tagIds = ["mist"];
    const anyEmpty: TagReferenceSources = { ...noReferences, activeTagFilters: ["group:folder-empty"] };
    expect(buildFolderDeletionMessage(draft, "folder-empty", anyEmpty, saved)).toBe(
      `Delete folder "Empty"?\n\nThis removes 1 tag and ${zeroReferences}`,
    );
  });

  it("counts an emptied folder's filter terms once the edit has removed a saved tag", () => {
    // Ash and Soot were deleted earlier in this unsaved edit, so saving cleans up "Any Unused" and,
    // with it, the terms for any other folder or category deleted in the same edit.
    const saved = createTaxonomy();
    const draft = createTaxonomy();
    delete draft.tagsById.ash;
    delete draft.tagsById.soot;
    draft.subcategoriesById["folder-unused"].tagIds = [];
    const groupTerms: TagReferenceSources = {
      ...noReferences,
      activeTagFilters: ["group:folder-unused"],
      excludedTagFilters: ["group:folder-empty", "group:cat-empty"],
    };
    const oneSavedFilter =
      "0 track tag assignments, 0 playlist tag assignments, 0 artist tag assignments, " +
      "1 saved filter reference, and 0 smart playlist criteria references.";
    expect(buildFolderDeletionMessage(draft, "folder-unused", groupTerms, saved)).toBe(
      `Delete folder "Unused"?\n\nThis removes 0 tags and ${oneSavedFilter}`,
    );
    expect(buildFolderDeletionMessage(draft, "folder-empty", groupTerms, saved)).toBe(
      `Delete folder "Empty"?\n\nThis removes 0 tags and ${oneSavedFilter}`,
    );
    expect(buildCategoryDeletionMessage(draft, "cat-empty", groupTerms, saved)).toBe(
      `Delete category "Nothing here"?\n\nThis removes 0 folders, 0 tags, and ${oneSavedFilter}`,
    );
  });

  it("counts folders inside folders when deleting a category", () => {
    // Weather holds Storm, Deep storm inside it, and Calm.
    expect(buildCategoryDeletionMessage(createTaxonomy(), "cat-weather", noReferences)).toBe(
      `Delete category "Weather"?\n\nThis removes 3 folders, 5 tags, and ${zeroReferences}`,
    );
  });
});

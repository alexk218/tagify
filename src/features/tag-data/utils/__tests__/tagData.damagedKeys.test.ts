import { expect, it } from "vitest";
import { collectMatchingTrackUris } from "@/utils/smartPlaylist.syncUtils";
import type { TagDataStructure } from "@/types/tagData";
import { normalizeTagDataStructure } from "@/utils/tagData.schema";
import { buildTaxonomyFromCategoryTree, TAG_DATA_SCHEMA_VERSION } from "@/utils/tagTaxonomy";

const DAMAGED = `spotify:track:${"1".repeat(22)}`;
const OTHER = `spotify:track:${"2".repeat(22)}`;
const taxonomy = buildTaxonomyFromCategoryTree([]);
const saved = { rating: 4, energy: 5, bpm: 120, tagIds: [], dateCreated: 1, dateModified: 2 };

const load = (camelotKey: unknown) => normalizeTagDataStructure({
  schemaVersion: TAG_DATA_SCHEMA_VERSION, taxonomy, playlists: {}, artists: {}, smartPlaylists: [],
  tracks: { [DAMAGED]: { ...saved, camelotKey }, [OTHER]: { ...saved, camelotKey: "8A" } },
} as unknown as TagDataStructure).tracks;

const rated = { includeTagClauses: [], clauseConnectors: [], ratingFilters: [4], energyMinFilter: null, energyMaxFilter: null, bpmMinFilter: null, bpmMaxFilter: null };

it.each([[8], [true], [{ key: "8A" }], [["8A"]]])("a saved key that isn't text (%j) is left out on loading, and Smart Playlists can check every song", (damaged) => {
  const tracks = load(damaged);
  expect(tracks[DAMAGED]).toStrictEqual(saved);
  expect(collectMatchingTrackUris(tracks, rated, taxonomy)).toEqual([DAMAGED, OTHER]);
  expect(collectMatchingTrackUris(tracks, { ...rated, camelotKeyFilters: ["8A"] }, taxonomy)).toEqual([OTHER]);
});

it("keeps every key that is text, a cleared key, and no key", () => {
  expect(["8A", "8 a", "", null].map((key) => load(key)[DAMAGED].camelotKey)).toEqual(["8A", "8 a", "", null]);
  expect(load(undefined)[DAMAGED]).not.toHaveProperty("camelotKey");
});

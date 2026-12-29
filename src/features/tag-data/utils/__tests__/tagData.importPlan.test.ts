import { describe, expect, it } from "vitest";
import { createEmptyTaxonomy, TAG_DATA_SCHEMA_VERSION } from "@/utils/tagTaxonomy";
import { normalizeTagDataStructure } from "../tagData.schema";
import { buildTagifyBackupEnvelopeV2, validateTagDataBackup } from "../tagData.backup";
import { defaultTagData } from "@/constants/defaultTagData";
import type { TagDataStructure, TrackData } from "@/types/tagData";
import {
  checkImportFile,
  describeImportSummary,
  importChangesNothing,
  planImport,
  sameImportValue,
} from "../tagData.importPlan";

// Invented music only.
const tags = ["house", "techno", "ambient", "jazz", "funk", "soul", "disco", "dub", "drill", "grime", "garage", "trance"];
function taxonomy() {
  const tree = createEmptyTaxonomy();
  tree.categoryOrder = ["genre"];
  tree.categoriesById.genre = { id: "genre", name: "Genre", subcategoryIds: [], childIds: tags };
  tree.tagsById = Object.fromEntries(tags.map((id) => [id, { id, name: id[0].toUpperCase() + id.slice(1), subcategoryId: "genre" }]));
  return tree;
}
function library(): TagDataStructure {
  const tracks: Record<string, TrackData> = {};
  for (let index = 0; index < 30; index++) {
    tracks[`spotify:track:invented${index}`] = {
      rating: index % 5, energy: 3, bpm: 120, tagIds: [tags[index % tags.length], "house"].filter((tag, i, all) => all.indexOf(tag) === i),
      dateCreated: 1000 + index, dateModified: 2000 + index, name: `Paper Lantern ${index}`,
    } as TrackData;
  }
  return normalizeTagDataStructure({
    schemaVersion: TAG_DATA_SCHEMA_VERSION,
    taxonomy: taxonomy(),
    tracks, playlists: {}, artists: {}, smartPlaylists: [],
  });
}
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

describe("checkImportFile", () => {
  it("accepts the library's own export and a plain tag data file", () => {
    const current = library();
    expect(checkImportFile(current)).toEqual({ problems: [], notes: [] });
    expect(checkImportFile(buildTagifyBackupEnvelopeV2(current)).problems).toEqual([]);
    expect(checkImportFile(normalizeTagDataStructure(clone(defaultTagData))).problems).toEqual([]);
  });

  it("accepts an old file that lists categories instead of a tag list", () => {
    const legacy = {
      version: "1.0",
      categories: [{ id: "genre", name: "Genre", subcategories: [{ id: "styles", name: "Styles", tags: [{ id: "house", name: "House" }] }] }],
      tracks: { "spotify:track:invented1": { rating: 3, energy: 4, tagIds: ["house"], dateCreated: 1, dateModified: 2 } },
      playlists: {},
    };
    expect(checkImportFile(legacy)).toEqual({ problems: [], notes: [] });
  });

  it("refuses files that aren't backups, with nothing saved", () => {
    expect(checkImportFile({ hello: "world" }).problems.length).toBeGreaterThan(0);
    expect(checkImportFile(null).problems.length).toBeGreaterThan(0);
    expect(checkImportFile({ ...buildTagifyBackupEnvelopeV2(library()), envelopeVersion: 9 }).problems[0]).toMatch(/newer version/);
  });

  it("refuses broken tag lists and records, grouping repeats with a count", () => {
    const file = clone(library()) as unknown as Record<string, any>;
    file.taxonomy.tagsById.house.name = "";
    file.taxonomy.tagsById.techno.subcategoryId = "missing-group";
    file.taxonomy.tagsById.ambient.parentId = "missing-group";
    file.tracks["spotify:track:invented1"].rating = 9;
    file.tracks["spotify:track:invented2"].rating = 9;
    file.tracks["not-a-link"] = { tagIds: [] };
    file.unexpected = true;
    const { problems } = checkImportFile(file);
    expect(problems.join("\n")).toMatch(/no name/);
    expect(problems.join("\n")).toMatch(/group that isn't in the file/);
    expect(problems.join("\n")).toMatch(/2 songs/);
    expect(problems.join("\n")).toMatch(/Spotify links/);
    expect(problems.length).toBeLessThanOrEqual(9);
  });

  it("refuses a file whose notes, settings or Community details are damaged, before anything is saved", () => {
    const file = (details: Record<string, unknown>) => ({
      ...clone(buildTagifyBackupEnvelopeV2(library())),
      ...details,
    });
    const uri = "spotify:track:0000000000000000000001";
    expect(checkImportFile(file({ privateNotes: { [uri]: { text: "kept" } }, appState: { preferences: {} } })).problems).toEqual([]);
    for (const [details, problem] of [
      [{ privateNotes: { [uri]: { text: 7 } } }, "The file's private notes are damaged."],
      [{ privateNotes: [] }, "The file's private notes are damaged."],
      [{ appState: "on" }, "The file's saved settings are damaged."],
      [{ appState: { preferences: ["on"] } }, "The file's saved settings are damaged."],
      [{ community: { installations: [null] } }, "The file's Community details are damaged."],
      [{ community: { publicationPolicy: "all" } }, "The file's Community details are damaged."],
    ] as const) {
      expect(checkImportFile(file(details)).problems).toEqual([problem]);
      expect(() => validateTagDataBackup(file(details))).toThrow(problem);
    }
  });

  it("refuses tag data saved by a newer Tagify instead of guessing at it", () => {
    const newer = { ...library(), schemaVersion: TAG_DATA_SCHEMA_VERSION + 1 };
    expect(checkImportFile(newer).problems).toEqual([expect.stringMatching(/newer version of Tagify/)]);
    expect(() => validateTagDataBackup(newer)).toThrow(/newer version of Tagify/);
  });

  it("only notes songs pointing at tags the file doesn't have, since older libraries can hold them", () => {
    const file = clone(library());
    file.tracks["spotify:track:invented3"].tagIds.push("long-gone");
    const result = checkImportFile(file);
    expect(result.problems).toEqual([]);
    expect(result.notes.length).toBe(1);
  });
});

describe("planImport", () => {
  it("plans nothing for an unchanged re-import", () => {
    const current = library();
    expect(importChangesNothing(planImport(current, clone(current)))).toBe(true);
  });

  it("doesn't count what Tagify notes down itself while checking a Smart Playlist", () => {
    const smart = { id: "smart_dusk", playlistId: "inventedplaylist", playlistName: "Dusk", isActive: true, createdAt: 10, updatedAt: 20, criteria: {} };
    const at = (lastSyncAt: number, uris: string[], playlistName = "Dusk") =>
      ({ ...library(), smartPlaylists: [{ ...smart, playlistName, lastSyncAt, smartPlaylistTrackUris: uris }] }) as unknown as TagDataStructure;
    const current = at(2, ["spotify:track:invented1", "spotify:track:invented2"]);
    expect(importChangesNothing(planImport(current, at(1, ["spotify:track:invented1"])))).toBe(true);
    const renamed = planImport(current, at(1, ["spotify:track:invented1"], "Twilight"));
    expect(renamed.smartPlaylists?.after?.[0].playlistName).toBe("Twilight");
  });

  it("counts renames without touching songs and keeps every song's dates", () => {
    const current = library();
    const incoming = clone(current);
    incoming.taxonomy!.tagsById.house.name = "Deep House";
    incoming.taxonomy!.tagsById.techno.name = "Hard Techno";
    incoming.tracks["spotify:track:invented4"].rating = 5;
    incoming.tracks["spotify:track:invented4"].dateModified = 1;
    incoming.tracks["spotify:track:invented4"].dateCreated = 1;
    const plan = planImport(current, incoming);
    expect(plan.summary).toMatchObject({ tagsRenamed: 2, tagsRemoved: 0, songsOtherChanges: 1, songsLosingTags: 0, strongWarning: false });
    expect(Object.keys(plan.tracks)).toEqual(["spotify:track:invented4"]);
    expect(plan.tracks["spotify:track:invented4"].after).toMatchObject({ rating: 5, dateModified: 2004, dateCreated: 1004 });
    expect(describeImportSummary(plan.summary)).toContain("2 tags renamed");
  });

  it("ignores a reordered tag list on a song and key order", () => {
    const current = library();
    const incoming = clone(current);
    incoming.tracks["spotify:track:invented5"].tagIds.reverse();
    expect(importChangesNothing(planImport(current, incoming))).toBe(true);
    expect(sameImportValue({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 })).toBe(true);
    expect(sameImportValue([1, 2], [2, 1])).toBe(false);
  });

  it("warns strongly when many tags disappear or many songs lose tags", () => {
    const current = library();
    const incoming = clone(current);
    for (const tag of tags.slice(1, 11)) delete incoming.taxonomy!.tagsById[tag];
    for (const track of Object.values(incoming.tracks)) track.tagIds = track.tagIds.filter((id) => id === "house");
    const plan = planImport(current, incoming);
    expect(plan.summary.tagsRemoved).toBe(10);
    expect(plan.summary.songsLosingTags).toBeGreaterThan(0);
    expect(plan.summary.strongWarning).toBe(true);
  });

  it("counts songs added and removed, and doesn't warn for a small removal", () => {
    const current = library();
    const incoming = clone(current);
    delete incoming.tracks["spotify:track:invented0"];
    incoming.tracks["spotify:track:invented99"] = { rating: 1, energy: 0, bpm: null, tagIds: ["jazz"], dateCreated: 5, dateModified: 6 } as TrackData;
    const plan = planImport(current, incoming);
    expect(plan.summary).toMatchObject({ songsAdded: 1, songsRemoved: 1, strongWarning: false });
    expect(plan.tracks["spotify:track:invented0"].after).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { editSavedTrack } from "@/extensions/extensionEdits";
import type { TagDataStructure, TrackData } from "@/types/tagData";
import { applyBatchTagUpdatesToData } from "../tagData.batchUpdates";

/** A saved song whose tag list is damaged: not a list, or a list holding other things. */
const song = (tagIds: unknown) => ({ rating: 3, energy: 5, bpm: null, tagIds, dateCreated: 1, dateModified: 2 }) as TrackData;

function bulk(tagIds: unknown, toAdd: string[], toRemove: string[] = []) {
  const data = { tracks: { song: song(tagIds) } } as unknown as TagDataStructure;
  return applyBatchTagUpdatesToData(data, [{ trackUri: "song", toAdd, toRemove }], 9).finalTrackDataMap.song?.tagIds;
}
const spotifyViews = (tagIds: unknown, addTagIds: string[], removeTagIds: string[] = []) =>
  editSavedTrack(song(tagIds), { addTagIds, removeTagIds }, 9)?.tagIds;

describe("damaged saved tag lists (existing behaviour, not endorsed)", () => {
  it("text: bulk edits split it into letters, Spotify's views drop it", () => {
    expect(bulk("calm", ["warm"])).toEqual(["c", "a", "l", "m", "warm"]);
    expect(spotifyViews("calm", ["warm"])).toEqual(["warm"]);
  });

  it("a number or an object: bulk edits fail, Spotify's views drop it", () => {
    for (const damaged of [5, { calm: true }]) {
      expect(() => bulk(damaged, ["warm"])).toThrow(TypeError);
      expect(spotifyViews(damaged, ["warm"])).toEqual(["warm"]);
    }
  });

  it("entries that aren't text stay, in both", () => {
    const damaged = ["calm", 5, null, undefined, "late"];
    expect(bulk(damaged, ["warm"], ["calm"])).toEqual([5, null, undefined, "late", "warm"]);
    expect(spotifyViews(damaged, ["warm"], ["calm"])).toEqual([5, null, undefined, "late", "warm"]);
  });

  it("a gap in the list becomes an undefined entry, in both", () => {
    const damaged = ["calm", "late"];
    delete damaged[0];
    expect(bulk(damaged, ["warm"])).toStrictEqual([undefined, "late", "warm"]);
    expect(spotifyViews(damaged, ["warm"])).toStrictEqual([undefined, "late", "warm"]);
  });
});

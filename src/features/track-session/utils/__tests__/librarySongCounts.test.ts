import { afterEach, expect, it, vi } from "vitest";
import type { TrackData } from "@/types/tagData";
import { librarySongCounts } from "../librarySongCounts";

type Song = Pick<TrackData, "tagIds" | "rating" | "energy">;

/** How the page counted before: a set per song, then a second pass for the rated songs. */
function previousCounts(tracks: Record<string, Song>) {
  const counts = new Map<string, number>();
  for (const track of Object.values(tracks)) for (const tagId of new Set(track.tagIds)) counts.set(tagId, (counts.get(tagId) ?? 0) + 1);
  return {
    mostSongsOnOneTag: Math.max(0, ...counts.values()),
    ratedTrackCount: Object.values(tracks).filter((track) => track.rating > 0 || track.energy > 0).length,
  };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("gives the same counts as before, including songs that list a tag twice", () => {
  let seed = 7;
  const next = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const tags = ["a", "b", "c", "d", "e", "f"];
  for (let library = 0; library < 300; library += 1) {
    const tracks: Record<string, Song> = {};
    const songs = Math.floor(next() * 40);
    for (let index = 0; index < songs; index += 1) {
      tracks[`spotify:track:${index}`] = {
        tagIds: Array.from({ length: Math.floor(next() * 6) }, () => tags[Math.floor(next() * tags.length)]),
        rating: next() < 0.4 ? 0 : Math.ceil(next() * 10) / 2,
        energy: next() < 0.5 ? 0 : Math.ceil(next() * 10),
      };
    }
    expect(librarySongCounts(tracks)).toEqual(previousCounts(tracks));
  }
  expect(librarySongCounts({})).toEqual({ mostSongsOnOneTag: 0, ratedTrackCount: 0 });
});

it("reads the library once and builds no set per song", () => {
  const tracks: Record<string, Song> = {};
  for (let index = 0; index < 50; index += 1) tracks[`spotify:track:${index}`] = { tagIds: ["a", "b", "a"], rating: index % 2, energy: 0 };
  let sets = 0;
  vi.stubGlobal("Set", class extends Set { constructor(values?: readonly unknown[] | null) { super(values); sets += 1; } });
  const reads = vi.spyOn(Object, "values");
  expect(librarySongCounts(tracks)).toEqual({ mostSongsOnOneTag: 50, ratedTrackCount: 25 });
  expect(sets).toBe(0);
  expect(reads).toHaveBeenCalledTimes(1);
  reads.mockClear();
  previousCounts(tracks);
  expect(sets).toBe(50);
  expect(reads).toHaveBeenCalledTimes(2);
});

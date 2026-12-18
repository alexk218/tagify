// @vitest-environment node
import { describe, expect, it } from "vitest";
import { SORT_OPTIONS, SORT_ORDERS } from "@/constants/trackList";
import { sortTrackEntries } from "@/features/track-session/utils/trackList.logic";
import type { TrackListEntry } from "@/features/track-session/model/trackList.types";

const entry = (id: string, tagIds: string[] | undefined, dateModified: number, rating = 0): TrackListEntry => [
  `spotify:track:${id}`,
  { rating, energy: 0, bpm: null, tagIds: tagIds as string[], dateModified },
];

// "e" has only a rating: rating, energy and BPM don't count as tags.
const entries = [
  entry("a", ["t1"], 1),
  entry("b", ["t1", "t2", "t3"], 2),
  entry("c", ["t1"], 3),
  entry("d", ["t1", "t2"], 4),
  entry("e", undefined, 5, 4),
];
const ids = (sorted: TrackListEntry[]) => sorted.map(([uri]) => uri.slice("spotify:track:".length));
const sort = (sortOrder: (typeof SORT_ORDERS)[keyof typeof SORT_ORDERS]) =>
  ids(sortTrackEntries(entries, {}, { sortBy: SORT_OPTIONS.TAG_COUNT, sortOrder }));

describe("sort by number of tags", () => {
  it("puts the most tagged songs first, with ties in Last updated order", () => {
    expect(sort(SORT_ORDERS.DESC)).toEqual(["b", "d", "c", "a", "e"]);
  });

  it("puts the least tagged songs first when ascending, ties still newest first", () => {
    expect(sort(SORT_ORDERS.ASC)).toEqual(["e", "c", "a", "d", "b"]);
  });
});

import { describe, expect, it } from "vitest";
import { isTrackEmpty } from "@/features/tag-data";
import type { TrackData } from "@/types/tagData";
import { matchesQueueGap } from "../taggingQueue.logic";

/**
 * The tagging queue has its own check for a song with nothing set on it, next to the shared one
 * that decides whether a song stays in the library (see tag-data's tagData.annotationRules tests).
 */
const NOTHING_SET: TrackData = { rating: 0, energy: 0, bpm: null, tagIds: [], name: "Velvet Harbor", artists: "Paper Lanterns" };
const untagged = (song: TrackData) => matchesQueueGap(song, "untagged", new Set());

describe("a song with nothing set on it, in the tagging queue and the shared check", () => {
  it.each<[string, Partial<TrackData>, boolean]>([
    ["nothing", {}, true], ["a BPM and key", { bpm: 120, camelotKey: "8A" }, true],
    ["only a rating", { rating: 0.5 }, false], ["only energy", { energy: 1 }, false], ["only a tag", { tagIds: ["tag_calm"] }, false],
  ])("both agree: %s", (_name, change, empty) => {
    const song = { ...NOTHING_SET, ...change };
    expect([untagged(song), isTrackEmpty(song)]).toEqual([empty, empty]);
  });

  it.each<[string, Partial<TrackData>]>([
    ["linked to another release", { recordingGroupId: "invented-group" }], ["kept apart from its other releases", { recordingReuseDisabled: true }],
    ["no energy saved at all", { energy: undefined }], ["a rating below zero", { rating: -1 }],
  ])("only the queue calls it untagged: %s (existing behaviour, not endorsed)", (_name, change) => {
    const song = { ...NOTHING_SET, ...change } as TrackData;
    expect([untagged(song), isTrackEmpty(song)]).toEqual([true, false]);
  });
});

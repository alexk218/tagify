import { describe, expect, it } from "vitest";
import type { TagDataStructure, TrackData } from "@/types/tagData";
import { buildExportData } from "../tagData.export";
import { libraryWith, SONG_ID, SONG_URI } from "./annotationRuleCopies";

/**
 * The export file leaves out records with no rating, energy or tags. It doesn't look at song links.
 * Rows under "existing behaviour, not endorsed" record today's answer; they don't say it is right.
 */
const NOTHING_SET: TrackData = { rating: 0, energy: 0, bpm: null, tagIds: [], name: "Velvet Harbor", artists: "Paper Lanterns" };
const PLAYLIST_URI = `spotify:playlist:${SONG_ID}`;
const ARTIST_URI = `spotify:artist:${SONG_ID}`;
const missing = undefined as unknown as number;

const exportedSong = (change: Partial<TrackData>) =>
  SONG_URI in buildExportData(libraryWith({ [SONG_URI]: { ...NOTHING_SET, ...change } })).tracks;
function exportedEntities(change: { rating?: number; energy?: number; tagIds?: string[] }) {
  const record = { rating: 0, energy: 0, tagIds: [], name: "Invented Shelf", ...change };
  const library: TagDataStructure = { ...libraryWith({}), playlists: { [PLAYLIST_URI]: record }, artists: { [ARTIST_URI]: record } };
  const result = buildExportData(library);
  return { playlist: PLAYLIST_URI in result.playlists, artist: ARTIST_URI in result.artists };
}

describe("which records the export file includes", () => {
  it.each<[string, { rating?: number; energy?: number; tagIds?: string[] }, boolean]>([
    ["nothing set", {}, false],
    ["only a rating", { rating: 0.5 }, true],
    ["only energy", { energy: 1 }, true],
    ["only a tag", { tagIds: ["tag_calm"] }, true],
  ])("%s", (_name, change, included) => {
    expect(exportedSong(change)).toBe(included);
    expect(exportedEntities(change)).toEqual({ playlist: included, artist: included });
  });

  it.each<[string, { rating?: number; energy?: number }]>([
    ["no rating saved at all", { rating: missing }],
    ["no energy saved at all", { energy: missing }],
    ["a rating below zero", { rating: -1 }],
  ])("%s: included (existing behaviour, not endorsed)", (_name, change) => {
    expect(exportedSong(change)).toBe(true);
    expect(exportedEntities(change)).toEqual({ playlist: true, artist: true });
  });

  it.each<[string, Partial<TrackData>]>([
    ["a confirmed link to another release", { recordingGroupId: "invented-group", recordingGroupConfirmed: true }],
    ["kept apart from its other releases", { recordingReuseDisabled: true }],
    ["a BPM the person typed", { bpm: 96, memberAudio: { bpm: 96 } }],
  ])("only %s: left out (existing behaviour, not endorsed)", (_name, change) => {
    expect(exportedSong(change)).toBe(false);
  });
});

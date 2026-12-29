// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { TrackData } from "@/types/tagData";
import type { SmartPlaylistFilterCriteria } from "../../model/smartPlaylist.types";
import { compileTrackCriteria, evaluateTrackMatchesCriteria } from "../smartPlaylist.criteria";

// What only the Smart Playlist matcher supports: the key range older saved playlists use.
// What it shares with the track list's filters is in track-session's filterMatchers.parity test.
const song = (camelotKey?: string | null): TrackData => ({ rating: 3, energy: 5, bpm: 120, tagIds: [], camelotKey });
const criteria = (overrides: Partial<SmartPlaylistFilterCriteria>): SmartPlaylistFilterCriteria => ({
  includeTagClauses: [], clauseConnectors: [], ratingFilters: [], energyMinFilter: null, energyMaxFilter: null,
  bpmMinFilter: null, bpmMaxFilter: null, ...overrides,
});
const matching = (keys: Array<string | null | undefined>, overrides: Partial<SmartPlaylistFilterCriteria>) =>
  keys.filter((key) => compileTrackCriteria(criteria(overrides), null)(song(key)));

describe("Smart Playlist key ranges", () => {
  it("includes both ends, and orders every A key before every B key", () => {
    const keys = ["1A", "6A", "7A", "9A", "10A", "12A", "1B", "7B", "12B"];
    expect(matching(keys, { camelotMinFilter: "7A", camelotMaxFilter: "9A" })).toEqual(["7A", "9A"]);
    expect(matching(keys, { camelotMinFilter: "10A" })).toEqual(["10A", "12A", "1B", "7B", "12B"]);
    expect(matching(keys, { camelotMaxFilter: "7A" })).toEqual(["1A", "6A", "7A"]);
  });

  it("matches nothing when the range is reversed", () => {
    expect(matching(["7A", "8A", "9A"], { camelotMinFilter: "9A", camelotMaxFilter: "7A" })).toEqual([]);
  });

  it("leaves out songs without a readable key only while a range end is set", () => {
    const keys = [undefined, null, "", "H", "13A"];
    expect(matching(keys, { camelotMinFilter: "1A" })).toEqual([]);
    expect(matching(keys, { camelotMaxFilter: "12B" })).toEqual([]);
    expect(matching(keys, {})).toEqual(keys);
    expect(matching(keys, { camelotMinFilter: null, camelotMaxFilter: null })).toEqual(keys);
  });

  it("ignores case and spaces in the range and the song, and ignores an unreadable range end", () => {
    expect(matching([" 8 a ", "10a"], { camelotMinFilter: "7 a", camelotMaxFilter: "9a" })).toEqual([" 8 a "]);
    expect(matching(["8A", null], { camelotMinFilter: "H", camelotMaxFilter: "" })).toEqual(["8A", null]);
  });

  it("uses the key list instead of the range when the list has a readable key", () => {
    const range = { camelotMinFilter: "10A", camelotMaxFilter: "12A" };
    expect(matching(["8A", "11A"], { camelotKeyFilters: ["8A"], ...range })).toEqual(["8A"]);
    expect(matching(["8A", "11A"], { camelotKeyFilters: ["H", "8A"], ...range })).toEqual(["8A"]);
    expect(matching(["8A", "11A"], { camelotKeyFilters: ["H"], ...range })).toEqual(["11A"]);
  });

  it("gives the same answer from the one-song check, together with the other rules", () => {
    const rules = criteria({ camelotMinFilter: "7A", camelotMaxFilter: "9A", ratingFilters: [3] });
    expect(evaluateTrackMatchesCriteria(song("8A"), rules, null)).toBe(true);
    expect(evaluateTrackMatchesCriteria({ ...song("8A"), rating: 4 }, rules, null)).toBe(false);
    expect(evaluateTrackMatchesCriteria(song("10A"), rules, null)).toBe(false);
  });
});

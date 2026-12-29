import { describe, expect, it, vi } from "vitest";
import { camelotKeyListRule, compileTrackRules, type TrackRuleChoices, type TrackRuleFilters, type TrackRuleSong } from "@/utils/trackRules";

const NO_FILTERS: TrackRuleFilters = {
  includeTagClauses: [], clauseConnectors: [], ratingFilters: [],
  energyMinFilter: null, energyMaxFilter: null, bpmMinFilter: null, bpmMaxFilter: null,
};
const SONG: TrackRuleSong = { rating: 3, energy: 5, bpm: 120, camelotKey: "8A", durationMs: 200_000, releaseDate: "2004-05" };
const TAG_IDS = ["rock", "calm"];

function matches(
  filters: Partial<TrackRuleFilters>,
  { song = {}, tagIds = TAG_IDS, ...choices }: { song?: Partial<Record<keyof TrackRuleSong, unknown>>; tagIds?: string[] } & Partial<TrackRuleChoices> = {},
): boolean {
  return compileTrackRules(
    { ...NO_FILTERS, ...filters },
    { matchesCamelotKey: null, filtersRatings: (ratings) => ratings.length > 0, asksEveryRule: false, ...choices },
    null,
  )({ ...SONG, ...song } as TrackRuleSong, tagIds);
}

describe("compileTrackRules", () => {
  it("lets every song through without filters", () => {
    expect(matches({})).toBe(true);
    expect(matches({}, { song: { rating: 0, energy: undefined, bpm: null, camelotKey: null, durationMs: undefined, releaseDate: undefined }, tagIds: [] })).toBe(true);
  });

  it("checks tags against the tag IDs it is given", () => {
    const includeTagClauses = [{ tagIds: ["rock"], excludedTagIds: ["loud"], operator: "AND" as const }];
    expect(matches({ includeTagClauses })).toBe(true);
    expect(matches({ includeTagClauses }, { tagIds: ["rock", "loud"] })).toBe(false);
    expect(matches({ includeTagClauses }, { tagIds: [] })).toBe(false);
  });

  it("matches exact ratings, and never an unrated song", () => {
    expect(matches({ ratingFilters: [3, 5] })).toBe(true);
    expect(matches({ ratingFilters: [4] })).toBe(false);
    expect(matches({ ratingFilters: [0] }, { song: { rating: 0 } })).toBe(false);
  });

  it("checks ratings only when the matcher says a rating filter is in use", () => {
    expect(matches({ ratingFilters: [4] }, { filtersRatings: () => true })).toBe(false);
    expect(matches({ ratingFilters: [4] }, { filtersRatings: () => false })).toBe(true);
  });

  it.each([
    ["energyMinFilter", 5, true], ["energyMinFilter", 6, false], ["energyMaxFilter", 5, true], ["energyMaxFilter", 4, false],
    ["bpmMinFilter", 120, true], ["bpmMinFilter", 121, false], ["bpmMaxFilter", 120, true], ["bpmMaxFilter", 119, false],
    ["lengthMinFilter", 200, true], ["lengthMinFilter", 201, false], ["lengthMaxFilter", 200, true], ["lengthMaxFilter", 199, false],
    ["releaseYearMinFilter", 2004, true], ["releaseYearMinFilter", 2005, false], ["releaseYearMaxFilter", 2004, true], ["releaseYearMaxFilter", 2003, false],
  ] as const)("%s %d includes the bound itself: %s", (field, bound, expected) => {
    expect(matches({ [field]: bound })).toBe(expected);
  });

  it.each([null, undefined])("doesn't match a BPM filter without a BPM (%s)", (bpm) => {
    expect(matches({ bpmMinFilter: 0 }, { song: { bpm } })).toBe(false);
    expect(matches({ bpmMaxFilter: 200 }, { song: { bpm } })).toBe(false);
  });

  it("asks the key rule it is given", () => {
    expect(matches({}, { matchesCamelotKey: (key) => key === "8A" })).toBe(true);
    expect(matches({}, { matchesCamelotKey: (key) => key !== "8A" })).toBe(false);
  });

  it.each([
    ["tags", { includeTagClauses: [{ tagIds: ["loud"], excludedTagIds: [], operator: "OR" as const }] }],
    ["rating", { ratingFilters: [4] }],
  ])("reads the key after a no from %s only when every rule is asked", (_name, filters) => {
    const matchesCamelotKey = vi.fn(() => true);
    expect(matches(filters, { matchesCamelotKey, asksEveryRule: false })).toBe(false);
    expect(matchesCamelotKey).not.toHaveBeenCalled();
    expect(matches(filters, { matchesCamelotKey, asksEveryRule: true })).toBe(false);
    expect(matchesCamelotKey).toHaveBeenCalledWith("8A");
  });
});

describe("camelotKeyListRule", () => {
  it("reads the song's key without case or spaces", () => {
    const rule = camelotKeyListRule(["8A", "9B"]);
    expect(["8A", "8 a", "9b", "8B", "H", "", null, undefined].map(rule)).toEqual([true, true, true, false, false, false, false, false]);
  });

  it("takes the wanted keys as they are", () => {
    expect(camelotKeyListRule(["8a"])("8A")).toBe(false);
  });
});

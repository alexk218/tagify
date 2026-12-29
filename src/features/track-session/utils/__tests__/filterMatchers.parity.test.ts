import { describe, expect, it } from "vitest";
import type { TagTaxonomy, TrackData } from "@/types/tagData";
import { sortCamelotKeys } from "@/utils/camelotKey";
import { toTagGroupFilterId, type TagFilterClause, type TagFilterOperator } from "@/utils/tagFilterGroups";
import type { SongDetailFilterCriteria } from "@/utils/songDetails";
import { evaluateTrackMatchesCriteria } from "@/features/smart-playlists";
import { filterTrackEntries } from "@/features/track-session/utils/trackList.logic";

/**
 * Smart Playlist rules and the track list's filters are matched by two separate functions. Each row
 * gives both the same song and the same rules, with the answer each one gives today. A row marked
 * "matchers differ" records existing behaviour; it doesn't say which answer is right.
 */
interface SharedRules extends SongDetailFilterCriteria {
  clauses: TagFilterClause[];
  connectors: TagFilterOperator[];
  ratings: number[];
  energyMin: number | null;
  energyMax: number | null;
  bpmMin: number | null;
  bpmMax: number | null;
  keys: string[];
}
type Answer = boolean | "throws";
const NO_RULES: SharedRules = { clauses: [], connectors: [], ratings: [], energyMin: null, energyMax: null, bpmMin: null, bpmMax: null, keys: [] };
const SONG: TrackData = { rating: 3, energy: 5, bpm: 120, camelotKey: "8A", tagIds: ["rock", "calm"], durationMs: 200_000, releaseDate: "2004-05" };

const TAXONOMY: TagTaxonomy = {
  categoryOrder: ["genre", "mood"],
  categoriesById: {
    genre: { id: "genre", name: "Genre", subcategoryIds: ["guitars", "empty"] },
    mood: { id: "mood", name: "Mood", subcategoryIds: ["moods"] },
  },
  subcategoriesById: {
    guitars: { id: "guitars", name: "Guitars", categoryId: "genre", tagIds: ["rock", "fuzz"] },
    empty: { id: "empty", name: "Empty", categoryId: "genre", tagIds: [] },
    moods: { id: "moods", name: "Moods", categoryId: "mood", tagIds: ["calm", "loud"] },
  },
  tagsById: Object.fromEntries([["rock", "guitars"], ["fuzz", "guitars"], ["calm", "moods"], ["loud", "moods"]]
    .map(([id, subcategoryId]) => [id, { id, name: id, subcategoryId, parentId: subcategoryId }])),
  customAccentsById: {},
  colorThemesById: {},
  ungroupedColorIds: [],
};
const group = toTagGroupFilterId;

function answer(run: () => boolean): Answer {
  try { return run(); } catch (error) {
    if (error instanceof TypeError) return "throws";
    throw error;
  }
}
function smartPlaylistAnswer(song: TrackData, rules: SharedRules, taxonomy: TagTaxonomy | null = TAXONOMY): Answer {
  const { clauses, connectors, ratings, energyMin, energyMax, bpmMin, bpmMax, keys, ...details } = rules;
  return answer(() => evaluateTrackMatchesCriteria(song, {
    includeTagClauses: clauses, clauseConnectors: connectors, ratingFilters: ratings, energyMinFilter: energyMin, energyMaxFilter: energyMax,
    bpmMinFilter: bpmMin, bpmMaxFilter: bpmMax, camelotKeyFilters: keys, ...details,
  }, taxonomy));
}
/** The filter itself: keys are passed on as given. */
function trackListAnswer(song: TrackData, rules: SharedRules, taxonomy: TagTaxonomy | null = TAXONOMY): Answer {
  const { clauses, connectors, ratings, energyMin, energyMax, bpmMin, bpmMax, keys, ...details } = rules;
  const uri = "spotify:track:invented";
  return answer(() => filterTrackEntries([[uri, song]], { [uri]: { name: "Velvet Harbor", artists: "Paper Lanterns" } }, {
    includeTagClauses: clauses, clauseConnectors: connectors, ratingFilters: ratings, energyMinFilter: energyMin, energyMaxFilter: energyMax,
    bpmMinFilter: bpmMin, bpmMaxFilter: bpmMax, normalizedCamelotKeyFilters: keys, searchTerm: "", ...details,
  }, taxonomy).length === 1);
}
/** As the app calls it: useTrackListControls cleans up the picked keys with sortCamelotKeys first. */
const trackListControlsAnswer = (song: TrackData, rules: SharedRules, taxonomy: TagTaxonomy | null = TAXONOMY) =>
  trackListAnswer(song, { ...rules, keys: sortCamelotKeys(rules.keys) }, taxonomy);

const any = (tagIds: string[], excludedTagIds: string[] = []): TagFilterClause => ({ tagIds, excludedTagIds, operator: "OR" });
const all = (tagIds: string[], excludedTagIds: string[] = []): TagFilterClause => ({ tagIds, excludedTagIds, operator: "AND" });
type Row = [name: string, song: Record<string, unknown>, rules: Partial<SharedRules>, expected: boolean];

const SAME: Row[] = [
  // Tags
  ["no rules match an untagged, unrated song", { tagIds: [], rating: 0, energy: 0, bpm: null, camelotKey: null }, {}, true],
  ["all of these tags", {}, { clauses: [all(["rock", "calm"])] }, true],
  ["all of these tags, one missing", {}, { clauses: [all(["rock", "loud"])] }, false],
  ["any of these tags", {}, { clauses: [any(["loud", "calm"])] }, true],
  ["any of these tags, none there", {}, { clauses: [any(["loud", "fuzz"])] }, false],
  ["a tag and not another", {}, { clauses: [any(["rock"], ["calm"])] }, false],
  ["only a NOT tag, on an untagged song", { tagIds: [] }, { clauses: [any([], ["calm"])] }, true],
  ["a tag that no longer exists", {}, { clauses: [any(["deleted"])] }, false],
  ["NOT a tag that no longer exists", {}, { clauses: [any([], ["deleted"])] }, true],
  ["a tag the song still has after it left the taxonomy", { tagIds: ["deleted"] }, { clauses: [any(["deleted"])] }, true],
  ["tag IDs are case sensitive", {}, { clauses: [any(["Rock"])] }, false],
  ["a tag listed as both wanted and NOT counts as wanted", {}, { clauses: [any(["rock"], ["rock"])] }, true],
  ["an empty group is ignored", { tagIds: [] }, { clauses: [any([])] }, true],
  ["an empty group between two others keeps the connector before the last one", { tagIds: ["calm"] },
    { clauses: [any(["rock"]), any([]), any(["calm"])], connectors: ["AND", "OR"] }, true],
  ["a missing connector between groups means OR", { tagIds: ["calm"] }, { clauses: [any(["rock"]), any(["calm"])] }, true],
  ["AND binds tighter than OR: A or (B and C)", { tagIds: ["rock"] },
    { clauses: [any(["rock"]), any(["calm"]), any(["loud"])], connectors: ["OR", "AND"] }, true],
  ["AND binds tighter than OR: (A and B) or C", { tagIds: ["rock"] },
    { clauses: [any(["rock"]), any(["calm"]), any(["loud"])], connectors: ["AND", "OR"] }, false],
  // Whole categories and folders
  ["any tag in a folder", { tagIds: ["fuzz"] }, { clauses: [any([group("guitars")])] }, true],
  ["any tag in a category reaches its folders", { tagIds: ["fuzz"] }, { clauses: [any([group("genre")])] }, true],
  ["any tag in a category, none there", { tagIds: ["fuzz"] }, { clauses: [any([group("mood")])] }, false],
  ["none in a category", { tagIds: ["fuzz"] }, { clauses: [any([], [group("mood")])] }, true],
  ["none in a category, one there", {}, { clauses: [any([], [group("mood")])] }, false],
  ["any tag in an empty folder", {}, { clauses: [any([group("empty")])] }, false],
  ["none in an empty folder", {}, { clauses: [any([], [group("empty")])] }, true],
  ["any tag in a deleted folder", {}, { clauses: [any([group("deleted")])] }, false],
  ["none in a deleted folder", {}, { clauses: [any([], [group("deleted")])] }, true],
  // Songs saved without a tag list
  ["no tag list, a wanted tag", { tagIds: undefined }, { clauses: [any(["rock"])] }, false],
  ["no tag list, a NOT tag", { tagIds: undefined }, { clauses: [any([], ["rock"])] }, true],
  ["no tag list, a deleted folder", { tagIds: undefined }, { clauses: [any([], [group("deleted")])] }, true],
  // Rating
  ["one of these ratings", {}, { ratings: [1, 3] }, true],
  ["another rating", {}, { ratings: [4, 5] }, false],
  ["half stars need the exact rating", { rating: 3.5 }, { ratings: [3, 4] }, false],
  ["an unrated song never matches a rating, even 0", { rating: 0 }, { ratings: [0] }, false],
  ["a missing rating", { rating: undefined }, { ratings: [3] }, false],
  // Energy
  ["energy at the lower bound", {}, { energyMin: 5 }, true],
  ["energy at the upper bound", {}, { energyMax: 5 }, true],
  ["energy just under the lower bound", {}, { energyMin: 6 }, false],
  ["energy just over the upper bound", {}, { energyMax: 4 }, false],
  ["energy bounds the wrong way round", {}, { energyMin: 6, energyMax: 4 }, false],
  ["energy 0 (not set) counts as under the upper bound", { energy: 0 }, { energyMax: 5 }, true],
  ["energy 0 (not set) with a lower bound of 1", { energy: 0 }, { energyMin: 1 }, false],
  ["a lower energy bound of 0 is still a filter: a missing energy fails it", { energy: undefined }, { energyMin: 0 }, false],
  ["missing energy with an upper bound", { energy: undefined }, { energyMax: 10 }, false],
  // BPM
  ["BPM at both bounds", {}, { bpmMin: 120, bpmMax: 120 }, true],
  ["BPM under the lower bound", {}, { bpmMin: 121 }, false],
  ["BPM over the upper bound by a fraction", { bpm: 120.4 }, { bpmMax: 120 }, false],
  ["unknown BPM with a lower bound of 0", { bpm: null }, { bpmMin: 0 }, false],
  ["unknown BPM with an upper bound", { bpm: null }, { bpmMax: 200 }, false],
  ["missing BPM with an upper bound", { bpm: undefined }, { bpmMax: 200 }, false],
  ["BPM 0 counts as under the upper bound", { bpm: 0 }, { bpmMax: 200 }, true],
  // Key
  ["one of these keys", {}, { keys: ["7A", "8A"] }, true],
  ["same number, other letter", {}, { keys: ["8B"] }, false],
  ["the song's key is read without case or spaces", { camelotKey: " 8 a" }, { keys: ["8A"] }, true],
  ["a song with an unreadable key", { camelotKey: "H" }, { keys: ["8A"] }, false],
  ["a song without a key", { camelotKey: undefined }, { keys: ["8A"] }, false],
  ["a song without a key and no key rule", { camelotKey: null }, {}, true],
  // Length and release year
  ["length at the lower bound", {}, { lengthMinFilter: 200 }, true],
  ["length just under the lower bound", { durationMs: 199_999 }, { lengthMinFilter: 200 }, false],
  ["the whole last second of the upper bound", { durationMs: 200_999 }, { lengthMaxFilter: 200 }, true],
  ["length over the upper bound", { durationMs: 201_000 }, { lengthMaxFilter: 200 }, false],
  ["unknown length with a lower bound of 0", { durationMs: undefined }, { lengthMinFilter: 0 }, false],
  ["impossible length", { durationMs: -1 }, { lengthMaxFilter: 200 }, false],
  ["release year at both bounds", {}, { releaseYearMinFilter: 2004, releaseYearMaxFilter: 2004 }, true],
  ["release year outside", {}, { releaseYearMinFilter: 2005 }, false],
  ["the earlier original year counts", { originalReleaseDate: "1977" }, { releaseYearMaxFilter: 1979 }, true],
  ["unknown release date", { releaseDate: undefined }, { releaseYearMaxFilter: 9999 }, false],
  ["length and year rules set to any", { durationMs: undefined, releaseDate: undefined },
    { lengthMinFilter: null, lengthMaxFilter: null, releaseYearMinFilter: null, releaseYearMaxFilter: null }, true],
  // Together
  ["every rule at once", {}, { clauses: [all(["rock", group("mood")], ["loud"])], ratings: [3], energyMin: 5, energyMax: 5, bpmMin: 120, bpmMax: 120,
    keys: ["8A"], lengthMinFilter: 200, lengthMaxFilter: 200, releaseYearMinFilter: 2004, releaseYearMaxFilter: 2004 }, true],
  ["one failing rule is enough", {}, { clauses: [any(["rock"])], ratings: [3], energyMin: 5, bpmMin: 120, keys: ["9A"] }, false],
];

const songWith = (overrides: Record<string, unknown>) => ({ ...SONG, ...overrides }) as TrackData;
const rulesWith = (overrides: Partial<SharedRules>): SharedRules => ({ ...NO_RULES, ...overrides });

describe("rules both matchers answer the same way", () => {
  it.each(SAME)("Smart Playlist: %s", (_name, song, rules, expected) => {
    expect(smartPlaylistAnswer(songWith(song), rulesWith(rules))).toBe(expected);
  });
  it.each(SAME)("track list: %s", (_name, song, rules, expected) => {
    expect(trackListAnswer(songWith(song), rulesWith(rules))).toBe(expected);
  });
  it("without a taxonomy, a category has no tags for either", () => {
    const anyMood = rulesWith({ clauses: [any([group("mood")])] });
    const noMood = rulesWith({ clauses: [any([], [group("mood")])] });
    expect([smartPlaylistAnswer(SONG, anyMood, null), smartPlaylistAnswer(SONG, noMood, null)]).toEqual([false, true]);
    expect([trackListAnswer(SONG, anyMood, null), trackListAnswer(SONG, noMood, null)]).toEqual([false, true]);
  });
});

type DifferentRow = [name: string, song: Record<string, unknown>, rules: Partial<SharedRules>, smartPlaylist: Answer, trackList: Answer];

// Keys as stored rather than cleaned up. The app never passes these to the track list's filter.
const DIFFERENT_KEYS: DifferentRow[] = [
  ["a wanted key in lower case", {}, { keys: ["8a"] }, true, false],
  ["a wanted key with a space", {}, { keys: ["8 A"] }, true, false],
  ["only an unreadable wanted key", {}, { keys: ["H"] }, true, false],
];
// Song records the types don't allow.
const DIFFERENT_RECORDS: DifferentRow[] = [
  ["no tag list, any tag in a folder", { tagIds: undefined }, { clauses: [any([group("guitars")])] }, "throws", false],
  ["no tag list, none in a folder", { tagIds: undefined }, { clauses: [any([], [group("guitars")])] }, "throws", true],
  ["a key that isn't text, no key rule", { camelotKey: 8 }, {}, "throws", true],
  ["a key that isn't text, a key rule and a failing rating", { camelotKey: 8 }, { keys: ["8A"], ratings: [5] }, false, "throws"],
];

describe("matchers differ: existing behaviour, not endorsed", () => {
  const rows = [...DIFFERENT_KEYS, ...DIFFERENT_RECORDS];
  it.each(rows)("Smart Playlist: %s", (_name, song, rules, smartPlaylist) => {
    expect(smartPlaylistAnswer(songWith(song), rulesWith(rules))).toBe(smartPlaylist);
  });
  it.each(rows)("track list: %s", (_name, song, rules, _smartPlaylist, trackList) => {
    expect(trackListAnswer(songWith(song), rulesWith(rules))).toBe(trackList);
  });
  it.each(DIFFERENT_KEYS)("the track list's controls remove the difference: %s", (_name, song, rules, smartPlaylist) => {
    expect(trackListControlsAnswer(songWith(song), rulesWith(rules))).toBe(smartPlaylist);
  });
});

function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomCase(next: () => number): { song: TrackData; rules: SharedRules } {
  const pick = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  const some = <T,>(items: readonly T[], chance: number) => items.filter(() => next() < chance);
  const maybe = <T,>(chance: number, value: () => T) => (next() < chance ? value() : null);
  const terms = ["rock", "fuzz", "calm", "loud", "deleted", ...["genre", "mood", "guitars", "moods", "empty", "deleted"].map(group)];
  return {
    song: songWith({
      rating: pick([undefined, 0, 1, 2, 3, 3.5, 4, 5]), energy: pick([undefined, 0, 1, 4, 5, 6, 10]), bpm: pick([undefined, null, 0, 90, 120, 120.4, 128]),
      camelotKey: pick([undefined, null, "", "H", "8A", "8 a", "9A", "8B"]), tagIds: some(["rock", "fuzz", "calm", "loud", "deleted"], 0.4),
      durationMs: pick([undefined, -1, 180_000, 200_000, 200_999, 201_000]), releaseDate: pick([undefined, "soon", "1995", "2004-05", "2011-03-01"]),
      originalReleaseDate: pick([undefined, undefined, "1977"]),
    }),
    rules: {
      clauses: Array.from({ length: pick([0, 0, 1, 1, 2, 3]) }, () => ({ tagIds: some(terms, 0.2), excludedTagIds: some(terms, 0.07), operator: pick(["AND", "OR"] as const) })),
      connectors: Array.from({ length: pick([0, 1, 2]) }, () => pick(["AND", "OR"] as const)),
      ratings: next() < 0.25 ? some([0, 1, 2, 3, 3.5, 4, 5], 0.6) : [],
      energyMin: maybe(0.15, () => pick([0, 1, 5])), energyMax: maybe(0.15, () => pick([0, 5, 10])),
      bpmMin: maybe(0.15, () => pick([0, 90, 120])), bpmMax: maybe(0.15, () => pick([120, 128, 200])),
      keys: next() < 0.25 ? some(["8A", "8a", "8 A", "9A", "8B", "H"], 0.4) : [],
      lengthMinFilter: maybe(0.1, () => pick([0, 180, 200])), lengthMaxFilter: maybe(0.1, () => pick([200, 201])),
      releaseYearMinFilter: maybe(0.1, () => pick([1970, 2004])), releaseYearMaxFilter: maybe(0.1, () => pick([1979, 2004, 2020])),
    },
  };
}

it("gives the same answer for 5,000 random songs and rules, as the app calls the matchers", () => {
  const next = random(6);
  let matched = 0;
  let keysAsStoredDiffer = 0;
  for (let index = 0; index < 5_000; index += 1) {
    const { song, rules } = randomCase(next);
    const smartPlaylist = smartPlaylistAnswer(song, rules);
    if (smartPlaylist === true) matched += 1;
    if (smartPlaylist !== trackListControlsAnswer(song, rules)) expect.fail(`Matchers differ for ${JSON.stringify({ song, rules })}`);
    if (smartPlaylist !== trackListAnswer(song, rules)) {
      keysAsStoredDiffer += 1;
      // Without the clean-up, only a key that isn't written the usual way can make them differ.
      expect(rules.keys).not.toEqual(sortCamelotKeys(rules.keys));
    }
  }
  // Enough of both answers, and enough unusual keys, for the comparison to mean something.
  expect(matched).toBeGreaterThan(500);
  expect(matched).toBeLessThan(4_500);
  expect(keysAsStoredDiffer).toBeGreaterThan(10);
});

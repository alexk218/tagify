import { expect, it } from "vitest";
import { evaluateTrackMatchesCriteria } from "@/features/smart-playlists";
import { filterTrackEntries } from "@/features/track-session/utils/trackList.logic";

/**
 * A song whose energy or BPM can't be compared with a number, which the types don't allow. The
 * track list asks every rule even after a no, so it throws; Smart Playlist stops at the first no.
 * Existing behaviour, not endorsed (see filterMatchers.parity.test.ts).
 */
const NOT_COMPARABLE = { valueOf: null, toString: null } as unknown as number;
type Rules = {
  includeTagClauses: []; clauseConnectors: []; ratingFilters: number[];
  energyMinFilter: number | null; energyMaxFilter: number | null;
  bpmMinFilter: number | null; bpmMaxFilter: number | null;
};
const RULES: Rules = {
  includeTagClauses: [], clauseConnectors: [], ratingFilters: [5],
  energyMinFilter: null, energyMaxFilter: null, bpmMinFilter: null, bpmMaxFilter: null,
};
type Song = { rating: number; energy: number; bpm: number | null; tagIds: string[] };
const listed = (song: Song, rules: Rules) => filterTrackEntries(
  [["spotify:track:invented", song]],
  { "spotify:track:invented": { name: "Velvet Harbor", artists: "Paper Lanterns" } },
  { ...rules, normalizedCamelotKeyFilters: [], searchTerm: "" },
  null,
).length === 1;

const CASES: Array<[string, Song, Rules]> = [
  ["energy from", { rating: 1, energy: NOT_COMPARABLE, bpm: 120, tagIds: [] }, { ...RULES, energyMinFilter: 3 }],
  ["energy to", { rating: 1, energy: NOT_COMPARABLE, bpm: 120, tagIds: [] }, { ...RULES, energyMaxFilter: 3 }],
  ["BPM from", { rating: 1, energy: 5, bpm: NOT_COMPARABLE, tagIds: [] }, { ...RULES, bpmMinFilter: 100 }],
  ["BPM to", { rating: 1, energy: 5, bpm: NOT_COMPARABLE, tagIds: [] }, { ...RULES, bpmMaxFilter: 100 }],
  ["BPM to, after an energy no", { rating: 5, energy: 1, bpm: NOT_COMPARABLE, tagIds: [] }, { ...RULES, energyMinFilter: 3, bpmMaxFilter: 100 }],
];

it.each(CASES)("the track list still reads %s on a song an earlier rule already left out, and throws", (_name, song, rules) => {
  expect(() => listed(song, rules)).toThrow(TypeError);
});

it.each(CASES)("Smart Playlist stops at the first no and never reads %s", (_name, song, rules) => {
  expect(evaluateTrackMatchesCriteria(song, rules, null)).toBe(false);
});

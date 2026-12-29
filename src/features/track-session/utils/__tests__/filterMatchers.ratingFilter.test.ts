import { expect, it } from "vitest";
import { evaluateTrackMatchesCriteria } from "@/features/smart-playlists";
import { filterTrackEntries } from "@/features/track-session/utils/trackList.logic";

/**
 * A rating filter that isn't a list, which the types don't allow. The two matchers read it
 * differently: existing behaviour, not endorsed (see filterMatchers.parity.test.ts).
 */
const NO_LIST = {} as unknown as number[];
const RULES = {
  includeTagClauses: [], clauseConnectors: [], ratingFilters: NO_LIST,
  energyMinFilter: null, energyMaxFilter: null, bpmMinFilter: null, bpmMaxFilter: null,
};
const song = (rating: number) => ({ rating, energy: 5, bpm: 120, tagIds: [] });
const listed = (rating: number) => filterTrackEntries(
  [["spotify:track:invented", song(rating)]],
  { "spotify:track:invented": { name: "Velvet Harbor", artists: "Paper Lanterns" } },
  { ...RULES, normalizedCamelotKeyFilters: [], searchTerm: "" },
  null,
).length === 1;

it("Smart Playlist ignores a rating filter that isn't a list", () => {
  expect(evaluateTrackMatchesCriteria(song(3), RULES, null)).toBe(true);
  expect(evaluateTrackMatchesCriteria(song(0), RULES, null)).toBe(true);
});

it("the track list leaves out unrated songs and throws on rated ones when the rating filter isn't a list", () => {
  expect(listed(0)).toBe(false);
  expect(() => listed(3)).toThrow(TypeError);
});

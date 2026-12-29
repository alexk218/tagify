// @vitest-environment node
import { describe, expect, it } from "vitest";
import { filterTrackEntries } from "@/features/track-session/utils/trackList.logic";
import type { TrackListEntry, TrackListFilterInputs } from "@/features/track-session/model/trackList.types";

// What only the track list's matcher supports: search, songs without info and local files.
// What it shares with Smart Playlist rules is in the filterMatchers.parity test. Invented music.
const HARBOR = "spotify:track:harbor";
const COMET = "spotify:track:comet";
const LOCAL = "spotify:local:Paper+Lanterns:Demo:Tin+Roof:180";
const NO_INFO = "spotify:track:no-info";
const LOCAL_NO_INFO = "spotify:local::::0";
const entries: TrackListEntry[] = [HARBOR, COMET, LOCAL, NO_INFO, LOCAL_NO_INFO].map((uri, index) =>
  [uri, { rating: index + 1, energy: 5, bpm: null, tagIds: [] }]);
const info = {
  [HARBOR]: { name: "Velvet Harbor", artists: "Paper Lanterns, Odd Comet" },
  [COMET]: { name: "Comet Season", artists: "The Quiet Mills" },
  [LOCAL]: { name: "Tin Roof", artists: "Paper Lanterns" },
};
const listed = (overrides: Partial<TrackListFilterInputs>) => filterTrackEntries(entries, info, {
  includeTagClauses: [], clauseConnectors: [], ratingFilters: [], energyMinFilter: null, energyMaxFilter: null,
  bpmMinFilter: null, bpmMaxFilter: null, normalizedCamelotKeyFilters: [], searchTerm: "", ...overrides,
}, null).map(([uri]) => uri);

describe("track list search and songs without info", () => {
  it("leaves out a song without info unless it is a local file", () => {
    expect(listed({})).toEqual([HARBOR, COMET, LOCAL, LOCAL_NO_INFO]);
  });

  it("searches names and artists, ignoring case", () => {
    expect(listed({ searchTerm: "cOmEt" })).toEqual([HARBOR, COMET]);
    expect(listed({ searchTerm: "paper lanterns" })).toEqual([HARBOR, LOCAL]);
    expect(listed({ searchTerm: "zzz" })).toEqual([]);
  });

  it("searches for spaces as typed, and never across the name and artists", () => {
    expect(listed({ searchTerm: "velvet harbor " })).toEqual([]);
    expect(listed({ searchTerm: " " })).toEqual([HARBOR, COMET, LOCAL]);
    expect(listed({ searchTerm: "harbor paper" })).toEqual([]);
  });

  it("leaves out a local file without info during any search, and still applies the other filters to it", () => {
    expect(listed({ searchTerm: "a" })).toEqual([HARBOR, COMET, LOCAL]);
    expect(listed({ ratingFilters: [5] })).toEqual([LOCAL_NO_INFO]);
    expect(listed({ ratingFilters: [4] })).toEqual([]);
  });

  it("needs both the search and the filters to match", () => {
    expect(listed({ searchTerm: "comet", ratingFilters: [2, 3] })).toEqual([COMET]);
  });
});

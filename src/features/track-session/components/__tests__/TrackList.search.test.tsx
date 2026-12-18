import React from "react";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useFilterState } from "@/features/filter-state";
import type { TagTaxonomy } from "@/types/tagData";
import type { TrackListTrackData } from "@/features/track-session/model/trackList.types";
import TrackList from "../TrackList";

// The song search: the box shows each key at once and the list catches up a moment later. These
// tests type with real input events outside act(), so React schedules its work the way it does in
// Spotify and the frame right after a key can be checked before the list's catch-up runs.

const taxonomy: TagTaxonomy = {
  categoryOrder: ["genre"],
  categoriesById: { genre: { id: "genre", name: "Genre", subcategoryIds: ["style"] } },
  subcategoriesById: { style: { id: "style", name: "Style", categoryId: "genre", tagIds: ["house", "chill"] } },
  tagsById: {
    house: { id: "house", name: "House", subcategoryId: "style", accentId: null },
    chill: { id: "chill", name: "Chill", subcategoryId: "style", accentId: null },
  },
  customAccentsById: {},
  colorThemesById: {},
  ungroupedColorIds: [],
};

const tracks: Record<string, TrackListTrackData> = {
  "spotify:track:house": { name: "House Track", artists: "House Artist", rating: 5, energy: 8, bpm: 124, tagIds: ["house"], dateModified: 3 },
  "spotify:track:chill": { name: "Chill Track", artists: "Chill Artist", rating: 4, energy: 3, bpm: 90, tagIds: ["chill"], dateModified: 2 },
  "spotify:track:deep": { name: "Deep Cut", artists: "Chill Artist", rating: 3, energy: 5, bpm: 118, tagIds: ["house"], dateModified: 1 },
};

function Harness() {
  const filters = useFilterState("tracks");
  return (
    <TrackList
      tracks={tracks}
      taxonomy={taxonomy}
      includeTagClauses={filters.includeTagClauses}
      clauseConnectors={filters.clauseConnectors}
      activeTagFilters={filters.activeTagFilters}
      excludedTagFilters={filters.excludedTagFilters}
      selectedClauseIndex={filters.selectedClauseIndex}
      activeTrackUri={null}
      onAddIncludeClause={filters.addIncludeClause}
      onRemoveIncludeClause={filters.removeIncludeClause}
      onSelectClause={filters.setSelectedClauseIndex}
      onSetIncludeClauseOperator={filters.setIncludeClauseOperator}
      onSetClauseConnector={filters.setClauseConnector}
      onRemoveTagFilter={filters.removeTagFilter}
      onToggleTagIncludeOff={filters.toggleTagIncludeOff}
      onMoveTagToClauseLane={filters.moveTagToClauseLane}
      onReplaceTagFilterFormula={filters.replaceTagFilterFormula}
      onPlayTrack={vi.fn()}
      onTagTrack={vi.fn()}
      onClearTagFilters={filters.clearTagFilters}
      onCreatePlaylist={vi.fn().mockResolvedValue(null)}
      onCreateSmartPlaylist={vi.fn()}
      smartPlaylists={[]}
      onSetSmartPlaylists={vi.fn()}
      onSyncPlaylist={vi.fn().mockResolvedValue(undefined)}
      onExportSmartPlaylists={vi.fn()}
      onImportSmartPlaylists={vi.fn()}
    />
  );
}

const box = () => screen.getByPlaceholderText("Search tracks...") as HTMLInputElement;
const rows = () => [...document.querySelectorAll("[id^='track-item-']")].map((row) => row.id.replace("track-item-spotify:track:", ""));
const count = () => document.querySelector("[class*='trackCount']")?.textContent;
const badge = () => document.querySelector("[class*='filterBadge']")?.textContent ?? null;
const playAllTitle = () => document.querySelector("[class*='playAllButton']")?.getAttribute("title");
const saved = () => localStorage.getItem("tagify:trackSearchTerm");

/** A key typed in the box: what the browser does, outside act(). */
function typeKey(text: string) {
  const input = box();
  input.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
/** The keystroke's own render has run (React runs it right after the event), nothing later yet. */
const afterKeystroke = async () => { await Promise.resolve(); await Promise.resolve(); };
/** Lets React's scheduled work run until `done` holds. */
async function until(done: () => boolean) {
  for (let task = 0; task < 50 && !done(); task++) await new Promise((resolve) => setTimeout(resolve, 0));
  expect(done()).toBe(true);
}
/** The count and the Play all title always describe the rows on screen. */
function expectCountsMatchRows() {
  const shown = rows().length;
  expect(count()).toMatch(new RegExp(`^${shown}(/3)? tracks?$`));
  expect(playAllTitle()).toBe(`Play all ${shown} ${shown === 1 ? "track" : "tracks"}`);
}

beforeAll(() => {
  vi.stubGlobal("IntersectionObserver", class { observe = vi.fn(); unobserve = vi.fn(); disconnect = vi.fn(); });
});
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("tagify:showFilterOptions", "true");
});
const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
afterEach(() => { actEnvironment.IS_REACT_ACT_ENVIRONMENT = true; });
const typeLikeSpotify = () => { actEnvironment.IS_REACT_ACT_ENVIRONMENT = false; };

describe("TrackList song search", () => {
  it("shows each key in the box at once and the list, its count and the Filters badge catch up together", async () => {
    render(<Harness />);
    expect(rows()).toEqual(["house", "chill", "deep"]);
    expect(count()).toBe("3 tracks");
    expect(badge()).toBeNull();
    typeLikeSpotify();

    typeKey("Chill");
    await afterKeystroke();
    // The keystroke's own frame: the box and the saved search already hold the new text...
    expect(box().value).toBe("Chill");
    expect(saved()).toBe("Chill");
    expect(document.activeElement).toBe(box());
    // ...while the list still shows the previous result, and everything describing it matches it.
    expect(rows()).toEqual(["house", "chill", "deep"]);
    expect(count()).toBe("3 tracks");
    expect(badge()).toBeNull();
    expectCountsMatchRows();

    await until(() => rows().length === 2);
    expect(rows()).toEqual(["chill", "deep"]);
    expect(count()).toBe("2/3 tracks");
    expect(badge()).toBe("1");
    expectCountsMatchRows();
    expect(document.activeElement).toBe(box());
  });

  it("ends on the last text when keys arrive faster than the list catches up", async () => {
    render(<Harness />);
    typeLikeSpotify();
    for (const text of ["D", "De", "Dee", "Deep"]) typeKey(text);
    await afterKeystroke();
    expect(box().value).toBe("Deep");
    expect(saved()).toBe("Deep");

    await until(() => rows().length === 1);
    expect(rows()).toEqual(["deep"]);
    expect(count()).toBe("1/3 tracks");
    expectCountsMatchRows();
  });

  it("deleting back to an empty box brings every song back with the plain count", async () => {
    render(<Harness />);
    typeLikeSpotify();
    typeKey("Hou");
    await until(() => rows().length === 1);
    typeKey("");
    await afterKeystroke();
    expect(box().value).toBe("");
    expect(saved()).toBe("");
    await until(() => rows().length === 3);
    expect(count()).toBe("3 tracks");
    expect(badge()).toBeNull();
  });

  it("Clear All empties the box and shows every song in the same frame", async () => {
    render(<Harness />);
    typeLikeSpotify();
    typeKey("House");
    await until(() => rows().length === 1);

    screen.getByRole("button", { name: "Clear All" }).dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await afterKeystroke();
    expect(box().value).toBe("");
    expect(saved()).toBe("");
    expect(rows()).toEqual(["house", "chill", "deep"]);
    expect(count()).toBe("3 tracks");
    expect(badge()).toBeNull();
  });

  it("opens with the saved search in the box and the list", () => {
    localStorage.setItem("tagify:trackSearchTerm", "Deep");
    render(<Harness />);
    expect(box().value).toBe("Deep");
    expect(rows()).toEqual(["deep"]);
    expect(count()).toBe("1/3 tracks");
  });

  it("restored settings bring back their saved search for the box and the list at once", () => {
    render(<Harness />);
    localStorage.setItem("tagify:trackSearchTerm", "Chill");
    act(() => { window.dispatchEvent(new CustomEvent("tagify:durableStateRestored")); });
    expect(box().value).toBe("Chill");
    expect(rows()).toEqual(["chill", "deep"]);
    expect(count()).toBe("2/3 tracks");
  });
});

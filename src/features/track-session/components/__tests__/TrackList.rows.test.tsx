import React, { useState } from "react";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { useFilterState } from "@/features/filter-state";
import type { TagTaxonomy } from "@/types/tagData";
import type { TaggedByOthersItem } from "@/features/community/taggedByOthers/taggedByOthersScan";
import type { TrackListCommunity } from "@/features/track-session/hooks/useTrackListCommunity";
import type { TrackListTrackData } from "@/features/track-session/model/trackList.types";
import { spacerHeights, stubListLayout } from "@/tests/virtualRowsLayout";
import TrackList from "../TrackList";

// The rows' markup was recorded from the list before rows became their own memoized component
// (TrackList.rows.test.tsx.snap); every state below must still produce exactly that markup.

const community = vi.hoisted(() => ({ current: null as unknown as TrackListCommunity }));
vi.mock("@/features/track-session/hooks/useTrackListCommunity", () => ({
  useTrackListCommunity: () => community.current,
}));
vi.mock("@/features/private-notes/hooks/usePrivateNotePreviews", () => ({
  usePrivateNotePreviews: () => ({ texts: { [`spotify:track:${"n".repeat(22)}`]: "Bring this one to the party" }, error: null, retry: () => {} }),
}));
const renders = vi.hoisted(() => ({ rows: 0 }));
vi.mock("@/components/ui", async (original) => {
  const actual = await original<typeof import("@/components/ui")>();
  return { ...actual, CoverPlay: (props: React.ComponentProps<typeof actual.CoverPlay>) => { renders.rows += 1; return <actual.CoverPlay {...props} />; } };
});

const taxonomy: TagTaxonomy = {
  categoryOrder: ["genre", "mood"],
  categoriesById: {
    genre: { id: "genre", name: "Genre", subcategoryIds: ["style"] },
    mood: { id: "mood", name: "Mood", subcategoryIds: ["feel"] },
  },
  subcategoriesById: {
    style: { id: "style", name: "Style", categoryId: "genre", tagIds: ["house", "techno"] },
    feel: { id: "feel", name: "Feel", categoryId: "mood", tagIds: ["warm", "dark"] },
  },
  tagsById: {
    house: { id: "house", name: "House", subcategoryId: "style", accentId: "rose" },
    techno: { id: "techno", name: "Techno", subcategoryId: "style", accentId: null },
    warm: { id: "warm", name: "Warm", subcategoryId: "feel", accentId: null },
    dark: { id: "dark", name: "Dark", subcategoryId: "feel", accentId: "blue" },
  },
  customAccentsById: {},
  colorThemesById: {},
  ungroupedColorIds: [],
};

const song = (letter: string) => `spotify:track:${letter.repeat(22)}`;
const A = song("a"), B = song("b"), C = song("c"), N = song("n"), LOCAL = "spotify:local:Some+Artist:Some+Album:Local+Tune:215";
const tracks: Record<string, TrackListTrackData> = {
  [A]: { name: "Alpha Song", artists: "Ana, Bo", rating: 4.5, energy: 7, bpm: 124, camelotKey: "8a", tagIds: ["warm", "house"], dateCreated: 1_700_000_000_000, dateModified: 1_700_000_500_000, albumImageUrl: "https://i.scdn.co/image/a" },
  [B]: { name: "Beta Song", artists: "Cy", rating: 0, energy: 3, bpm: null, tagIds: [], dateModified: 1_700_000_400_000 },
  [C]: { name: "Gamma Song", artists: "Di", rating: 2, energy: 0, bpm: 98, tagIds: ["techno", "dark", "gone"], dateModified: 1_700_000_300_000 },
  [N]: { name: "Noted Song", artists: "Ed", rating: 5, energy: 9, bpm: 128, camelotKey: "12B", tagIds: ["house"], dateModified: 1_700_000_200_000 },
  [LOCAL]: { rating: 3, energy: 0, bpm: null, tagIds: ["warm"], dateModified: 1_700_000_100_000 },
};
const tag = (label: string, people = 1) => ({ label, paths: [label], people });
const others: TaggedByOthersItem = { providerId: "a".repeat(22), people: 7, peopleCapped: false, sample: ["ana"], tags: [tag("House", 4), tag("Deep", 2), tag("Late", 1), tag("Club", 1)] };
const setCommunity = () => {
  const map = new Map([[A, others]]);
  community.current = { others: map, people: new Map([[A, 7]]), available: true, status: "done", othersFor: (uris) => new Map([...map].filter(([uri]) => uris.includes(uri))) };
};

const player = { uri: A as string | null, playing: false };
const playerListeners = new Set<() => void>();
const setPlayer = (uri: string | null, playing: boolean) => act(() => {
  player.uri = uri; player.playing = playing;
  playerListeners.forEach((listener) => listener());
});

let setLibrary: (next: Record<string, TrackListTrackData>) => void = () => {};
function Harness({ activeTrackUri, onTagTrack = () => {} }: { activeTrackUri: string | null; onTagTrack?: (uri: string) => void }) {
  const filters = useFilterState("tracks");
  const [library, setter] = useState(tracks);
  setLibrary = setter;
  return (
    <TrackList
      tracks={library}
      taxonomy={taxonomy}
      includeTagClauses={filters.includeTagClauses}
      clauseConnectors={filters.clauseConnectors}
      activeTagFilters={filters.activeTagFilters}
      excludedTagFilters={filters.excludedTagFilters}
      selectedClauseIndex={filters.selectedClauseIndex}
      activeTrackUri={activeTrackUri}
      onAddIncludeClause={filters.addIncludeClause}
      onRemoveIncludeClause={filters.removeIncludeClause}
      onSelectClause={filters.setSelectedClauseIndex}
      onSetIncludeClauseOperator={filters.setIncludeClauseOperator}
      onSetClauseConnector={filters.setClauseConnector}
      onRemoveTagFilter={filters.removeTagFilter}
      onToggleTagIncludeOff={filters.toggleTagIncludeOff}
      onMoveTagToClauseLane={filters.moveTagToClauseLane}
      onReplaceTagFilterFormula={filters.replaceTagFilterFormula}
      onPlayTrack={() => {}}
      onTagTrack={onTagTrack}
      onClearTagFilters={filters.clearTagFilters}
      onCreatePlaylist={async () => null}
      onCreateSmartPlaylist={async () => {}}
      smartPlaylists={[]}
      onSetSmartPlaylists={async () => {}}
      onSyncPlaylist={async () => undefined}
      onExportSmartPlaylists={() => {}}
      onImportSmartPlaylists={async () => ({ importedCount: 0, relinkedCount: 0, unresolvedCount: 0, verificationUnavailable: false })}
      onAddCommunityTags={async () => {}}
    />
  );
}

// The star ratings put a random number in their markup when they mount. Each one is named by when
// it first appeared, so a rating that mounted again would still show as a change.
const starIds = new Map<string, number>();
const rowsHtml = () => (document.querySelector("[id^='track-item-']")?.parentElement as HTMLElement).innerHTML
  .replace(/react-stars-(wrapper-)?(\d{6,})/g, (_, wrapper = "", id: string) => {
    if (!starIds.has(id)) starIds.set(id, starIds.size + 1);
    return `react-stars-${wrapper}#${starIds.get(id)}`;
  });

beforeAll(() => {
  vi.stubGlobal("IntersectionObserver", class { observe = vi.fn(); unobserve = vi.fn(); disconnect = vi.fn(); });
});
beforeEach(() => {
  localStorage.clear();
  starIds.clear();
  renders.rows = 0;
  player.uri = A; player.playing = false;
  playerListeners.clear();
  setCommunity();
  Object.assign(Spicetify.Player, {
    data: { get item() { return player.uri ? { uri: player.uri } : null; } },
    isPlaying: () => player.playing,
    addEventListener: (_event: string, listener: () => void) => { playerListeners.add(listener); },
    removeEventListener: (_event: string, listener: () => void) => { playerListeners.delete(listener); },
  });
});
afterEach(() => { vi.useRealTimers(); });

it("renders the same rows as before through playing, editing, opening others' tags and filtering by a tag", async () => {
  const user = userEvent.setup();
  render(<Harness activeTrackUri={C} />);
  expect(rowsHtml()).toMatchSnapshot("initial");
  await setPlayer(A, true);
  expect(rowsHtml()).toMatchSnapshot("playing A");
  await setPlayer(B, false);
  expect(rowsHtml()).toMatchSnapshot("B loaded, paused");
  await act(async () => { setLibrary({ ...tracks, [B]: { ...tracks[B], rating: 3, tagIds: ["techno"], dateModified: 1_700_000_600_000 } }); });
  expect(rowsHtml()).toMatchSnapshot("B edited");
  const alpha = screen.getByText("Alpha Song").closest("[id^='track-item-']") as HTMLElement;
  await user.click(within(alpha).getByRole("button", { name: /others/i }));
  expect(rowsHtml()).toMatchSnapshot("others' tags open");
  await user.click(within(alpha).getByText("Warm"));
  expect(rowsHtml()).toMatchSnapshot("filtered by Warm");
});

it("re-renders only the rows whose song, playing state or highlight changed", async () => {
  const user = userEvent.setup();
  const opened: string[] = [];
  const view = render(<Harness activeTrackUri={C} onTagTrack={(uri) => opened.push(`first ${uri}`)} />);
  expect(renders.rows).toBe(5);
  renders.rows = 0;
  await setPlayer(A, true);
  expect(renders.rows).toBe(1); // A starts playing
  await setPlayer(A, false);
  expect(renders.rows).toBe(2); // A pauses
  await setPlayer(B, false);
  expect(renders.rows).toBe(4); // A and B swap which one is loaded
  await act(async () => { setLibrary({ ...tracks, [N]: { ...tracks[N], rating: 2 } }); });
  expect(renders.rows).toBe(5); // only the edited song
  // A new handler from the page reaches the rows without re-rendering them.
  view.rerender(<Harness activeTrackUri={C} onTagTrack={(uri) => opened.push(`second ${uri}`)} />);
  expect(renders.rows).toBe(5);
  await user.click(document.getElementById(`track-item-${B}`)!);
  expect(opened).toEqual([`second ${B}`]);
  view.rerender(<Harness activeTrackUri={A} onTagTrack={() => {}} />);
  expect(renders.rows).toBe(7); // the editor moves from C to A
});

it("draws only the songs near the screen, and still goes back to the first 30 after a filter change further down", async () => {
  const layout = stubListLayout({ isRow: (element) => element.id.startsWith("track-item-"), rowHeight: 100 });
  try {
    const user = userEvent.setup();
    const SONGS = 500;
    // Listed newest first: list position p is "Song (499 - p)".
    const library = Object.fromEntries(Array.from({ length: SONGS }, (_, index): [string, TrackListTrackData] => [
      `spotify:track:${String(index).padStart(22, "0")}`,
      { name: `Song ${index}`, artists: "Ana", rating: 0, energy: 0, bpm: null, tagIds: ["house"], dateModified: 1_700_000_000_000 + index },
    ]));
    render(<div id="scroller" style={{ overflowY: "auto" }}><Harness activeTrackUri={null} /></div>);
    layout.attach();
    await act(async () => { setLibrary(library); });
    const list = document.querySelector("[id^='track-item-']")!.parentElement!;
    const rows = () => Array.from(list.querySelectorAll(":scope > [id^='track-item-']"));

    // No "Load More": the list is its full height from the start, with only the first songs drawn.
    expect(rows().length).toBeLessThanOrEqual(30);
    expect(rows()[0]).toHaveTextContent("Song 499");
    expect(screen.queryByRole("button", { name: /Load More/ })).not.toBeInTheDocument();
    expect(spacerHeights(list)).toEqual([(SONGS - rows().length) * 100]);

    layout.scrollTo(30_000);
    const first = 291; // (30,000 - 100 - 768 px of overscan) / 100 px per row
    expect(rows()[0]).toHaveTextContent(`Song ${SONGS - 1 - first}`);
    expect(screen.queryByText("Song 499")).not.toBeInTheDocument();
    const [before, after] = spacerHeights(list);
    expect(before).toBe(first * 100);
    expect(before + rows().length * 100 + after).toBe(SONGS * 100);

    // Filtering by a tag on a row down there used to show the first 30 songs again, ending the page
    // there (with Load More); the page still goes back to that point.
    const row = screen.getByText("Song 200").closest("[id^='track-item-']") as HTMLElement;
    await user.click(within(row).getByText("House"));
    expect(layout.scrollTop()).toBe(100 + 30 * 100 + 68 - 768);
  } finally {
    layout.restore();
  }
});

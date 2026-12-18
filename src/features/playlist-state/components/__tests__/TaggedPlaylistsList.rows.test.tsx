import React from "react";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TaggedPlaylistsList from "../TaggedPlaylistsList";
import { buildAlbumTrackSummaries } from "../../utils/albumTrackSummary";
import type { PlaylistData, TagTaxonomy, TrackData } from "@/types/tagData";

const rowRenders = vi.hoisted(() => ({ uris: [] as string[] }));

// Counts every row render while rendering the real row.
vi.mock("@/features/entity-views", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/entity-views")>();
  const CountedRow = (props: React.ComponentProps<typeof actual.EntityListRow>) => {
    rowRenders.uris.push(props.entityUri ?? "");
    return <actual.EntityListRow {...props} />;
  };
  return { ...actual, EntityListRow: CountedRow };
});
vi.mock("../../hooks/useAlbumTracks", () => {
  const membership = {};
  return { useAlbumMembership: () => membership, useAlbumTrackListLookups: () => {} };
});
vi.mock("../../hooks/useAlbumTrackTotals", () => {
  const totals = {};
  return { useKnownAlbumTrackTotals: () => totals, useAlbumTrackTotalLookups: () => {} };
});

const taxonomy: TagTaxonomy = {
  categoryOrder: ["genre"],
  categoriesById: { genre: { id: "genre", name: "Genre", subcategoryIds: ["style"] } },
  subcategoriesById: { style: { id: "style", name: "Style", categoryId: "genre", tagIds: ["house", "ambient"] } },
  tagsById: {
    house: { id: "house", name: "House", subcategoryId: "style" },
    ambient: { id: "ambient", name: "Ambient", subcategoryId: "style" },
  },
  customAccentsById: {},
  colorThemesById: {},
  ungroupedColorIds: [],
};

const ALBUMS = 30;
const playlists: Record<string, PlaylistData> = {};
const tracks: Record<string, TrackData> = {};
for (let album = 0; album < ALBUMS; album += 1) {
  const albumUri = `spotify:album:${album}`;
  // Half the albums are rated or tagged themselves; the rest are listed from their tracks.
  if (album % 2 === 0) {
    playlists[albumUri] = { name: `Album ${album}`, ownerName: `Artist ${album}`, imageUrl: `https://i.scdn.co/image/${album}`, rating: 4, energy: 0, tagIds: ["house"], dateModified: 1_700_000_000_000 + album, trackCount: 10 };
  }
  for (let index = 0; index < 3; index += 1) {
    tracks[`spotify:track:${album}-${index}`] = {
      rating: 3 + (index % 2), energy: 0, bpm: null, tagIds: index ? ["ambient"] : [], albumUri,
      albumName: `Album ${album}`, artists: `Artist ${album}`, albumImageUrl: `https://i.scdn.co/image/${album}`,
      dateModified: 1_690_000_000_000 + album * 10 + index,
    };
  }
}

// The app's filter state keeps these until the filters change.
const noClauses: never[] = [];
const noConnectors: never[] = [];
const noTagFilters: string[] = [];

function props(overrides: Partial<React.ComponentProps<typeof TaggedPlaylistsList>> = {}): React.ComponentProps<typeof TaggedPlaylistsList> {
  return {
    playlists,
    tracks,
    albumTrackSummaries: buildAlbumTrackSummaries(tracks, taxonomy),
    entityType: "album",
    taxonomy,
    includeTagClauses: noClauses,
    clauseConnectors: noConnectors,
    activeTagFilters: noTagFilters,
    excludedTagFilters: noTagFilters,
    activePlaylistUri: null,
    // New functions on every render, as the app passes them.
    onSelectPlaylist: vi.fn(),
    onOpenPlaylist: vi.fn(),
    onCycleTagFilter: vi.fn(),
    onToggleTagFilter: vi.fn(),
    onRemoveTagFilter: vi.fn(),
    onSetTagFilterOperator: vi.fn(),
    onClearTagFilters: vi.fn(),
    ...overrides,
  };
}

const rowFor = (name: string) => screen.getByRole("button", { name }).closest("li")!;

describe("TaggedPlaylistsList rows", () => {
  beforeEach(() => {
    window.localStorage.clear();
    rowRenders.uris = [];
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("renders only the album whose tracklist loaded", () => {
    const first = props();
    const { rerender } = render(<TaggedPlaylistsList {...first} />);
    expect(new Set(rowRenders.uris).size).toBe(ALBUMS);
    expect(within(rowFor("Album 7")).getByText("3 rated or tagged")).toBeInTheDocument();

    // As when Spotify returns album 7's tracklist: only its summary is a new object.
    const summaries = new Map(first.albumTrackSummaries);
    summaries.set("spotify:album:7", { ...summaries.get("spotify:album:7")!, totalTrackCount: 12 });
    rowRenders.uris = [];
    rerender(<TaggedPlaylistsList {...props({ albumTrackSummaries: summaries })} />);

    expect(rowRenders.uris).toEqual(["spotify:album:7"]);
    expect(within(rowFor("Album 7")).getByText("3/12 tracks")).toBeInTheDocument();
  });

  it("renders no rows when the app re-renders with the same albums", () => {
    const first = props();
    const { rerender } = render(<TaggedPlaylistsList {...first} />);
    rowRenders.uris = [];
    rerender(<TaggedPlaylistsList {...props({ albumTrackSummaries: first.albumTrackSummaries })} />);
    expect(rowRenders.uris).toEqual([]);
  });

  it("calls the handlers from the latest render", async () => {
    const first = props();
    const { rerender } = render(<TaggedPlaylistsList {...first} />);
    const latest = props({ albumTrackSummaries: first.albumTrackSummaries });
    rerender(<TaggedPlaylistsList {...latest} />);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Show Album 4 details" }));
    await user.click(screen.getByRole("button", { name: "Album 4" }));
    await user.click(within(rowFor("Album 4")).getByRole("button", { name: 'Filter albums by "House"' }));

    expect(first.onSelectPlaylist).not.toHaveBeenCalled();
    expect(latest.onSelectPlaylist).toHaveBeenCalledWith("spotify:album:4");
    expect(latest.onOpenPlaylist).toHaveBeenCalledWith("spotify:album:4");
    expect(latest.onToggleTagFilter).toHaveBeenCalledWith("house", "OR");
  });

  it("renders no rows when the rows near the screen are reported again unchanged", () => {
    let report: ((entries: Array<Partial<IntersectionObserverEntry>>) => void) | undefined;
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback: (entries: Array<Partial<IntersectionObserverEntry>>) => void) { report = callback; }
      observe() {}
      disconnect() {}
    });
    render(<TaggedPlaylistsList {...props()} />);
    const shown = Array.from(document.querySelectorAll<HTMLElement>("[data-entity-uri]")).slice(0, 5)
      .map((target) => ({ target, isIntersecting: true }));
    act(() => report!(shown));
    rowRenders.uris = [];
    act(() => report!(shown));
    expect(rowRenders.uris).toEqual([]);
  });
});

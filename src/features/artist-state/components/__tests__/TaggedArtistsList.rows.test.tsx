import React from "react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TaggedArtistsList from "../TaggedArtistsList";
import type { ArtistTrackInsights } from "@/features/track-insights";
import type { ArtistData, TagTaxonomy } from "@/types/tagData";

const rowRenders = vi.hoisted(() => ({ names: [] as string[] }));

// Counts every row render while rendering the real row.
vi.mock("@/features/entity-views", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/entity-views")>();
  const CountedRow = (props: React.ComponentProps<typeof actual.EntityListRow>) => {
    rowRenders.names.push(props.name);
    return <actual.EntityListRow {...props} />;
  };
  return { ...actual, EntityListRow: CountedRow };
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

const ARTISTS = 30;
const artists: Record<string, ArtistData> = Object.fromEntries(Array.from({ length: ARTISTS }, (_, index) => [
  `spotify:artist:${index}`,
  { name: `Artist ${index}`, rating: 3, energy: 0, tagIds: ["house"], followerCount: 1_000 * index + 234_567, genres: [], dateModified: 1_700_000_000_000 + index },
]));

type Summary = NonNullable<ReturnType<ArtistTrackInsights["summaries"]["get"]>>;
const summary = (artistName: string, taggedTrackCount: number): Summary => ({
  artistName, albumName: null, imageUrl: null, taggedTrackCount, ratedTrackCount: taggedTrackCount, ratingAverage: 4,
  energyTrackCount: 0, energyAverage: null, commonTags: [{ tagId: "ambient", trackCount: 2, coverage: 1 }], lastTaggedAt: 123,
});
// Ten tagged artists and five listed only from their songs, as the artist check builds them.
const firstSummaries = new Map<string, Summary>([
  ...Array.from({ length: 10 }, (_, index): [string, Summary] => [`spotify:artist:${index}`, summary(`Artist ${index}`, 2)]),
  ...Array.from({ length: 5 }, (_, index): [string, Summary] => [`spotify:artist:songs-${index}`, summary(`Song Artist ${index}`, 3)]),
]);
const insights = (summaries: ReadonlyMap<string, Summary>, pendingCount = 40): ArtistTrackInsights => ({
  summaries, pendingCount, isChecking: true, blockedUntil: 0, retry: vi.fn(),
});

// The app's filter state keeps these until the filters change.
const noClauses: never[] = [];
const noConnectors: never[] = [];
const noTagFilters: string[] = [];

function props(overrides: Partial<React.ComponentProps<typeof TaggedArtistsList>> = {}): React.ComponentProps<typeof TaggedArtistsList> {
  return {
    artists,
    taxonomy,
    includeTagClauses: noClauses,
    clauseConnectors: noConnectors,
    activeTagFilters: noTagFilters,
    excludedTagFilters: noTagFilters,
    activeArtistUri: null,
    // New functions on every render, as the app passes them.
    onSelectArtist: vi.fn(),
    onOpenArtist: vi.fn(),
    onCycleTagFilter: vi.fn(),
    onToggleTagFilter: vi.fn(),
    onRemoveTagFilter: vi.fn(),
    onSetTagFilterOperator: vi.fn(),
    onClearTagFilters: vi.fn(),
    ...overrides,
  };
}

const rowFor = (name: string) => screen.getByRole("button", { name }).closest("li")!;

describe("TaggedArtistsList rows", () => {
  beforeEach(() => {
    window.localStorage.clear();
    rowRenders.names = [];
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("formats follower counts with one number formatter", () => {
    let built = 0;
    vi.stubGlobal("Intl", Object.assign(Object.create(Intl), {
      NumberFormat: new Proxy(Intl.NumberFormat, {
        construct(target, args) {
          built += 1;
          return Reflect.construct(target, args);
        },
      }),
    }));
    const { rerender } = render(<TaggedArtistsList {...props()} />);
    rerender(<TaggedArtistsList {...props()} />);
    const builtByList = built;

    const row = screen.getByRole("button", { name: "Artist 7" }).closest("li")!;
    expect(within(row).getByText(`${new Intl.NumberFormat().format(241_567)} followers`)).toBeInTheDocument();
    // Thirty rows drawn twice: one formatter at most (none if an earlier render built it).
    expect(builtByList).toBeLessThanOrEqual(1);
  });

  it("renders only the artists whose songs were checked", () => {
    const { rerender } = render(<TaggedArtistsList {...props({ trackInsights: insights(firstSummaries) })} />);
    expect(new Set(rowRenders.names).size).toBe(ARTISTS + 5);
    expect(within(rowFor("Song Artist 2")).getByText("3 tracks rated or tagged so far")).toBeInTheDocument();

    // As when one more song is checked: only its artists get new summaries.
    const summaries = new Map(firstSummaries);
    summaries.set("spotify:artist:4", summary("Artist 4", 3));
    summaries.set("spotify:artist:songs-2", summary("Song Artist 2", 4));
    rowRenders.names = [];
    rerender(<TaggedArtistsList {...props({ trackInsights: insights(summaries, 39) })} />);

    expect(rowRenders.names.sort()).toEqual(["Artist 4", "Song Artist 2"]);
    expect(within(rowFor("Artist 4")).getByText("3 tracks rated or tagged so far")).toBeInTheDocument();
    expect(within(rowFor("Song Artist 2")).getByText("4 tracks rated or tagged so far")).toBeInTheDocument();
  });

  it("renders every row again when the check finishes", () => {
    const { rerender } = render(<TaggedArtistsList {...props({ trackInsights: insights(firstSummaries) })} />);
    rowRenders.names = [];
    rerender(<TaggedArtistsList {...props({ trackInsights: insights(firstSummaries, 0) })} />);

    expect(new Set(rowRenders.names).size).toBe(ARTISTS + 5);
    expect(within(rowFor("Song Artist 2")).getByText("3 tracks rated or tagged")).toBeInTheDocument();
  });

  it("renders no rows when the app re-renders with the same artists", () => {
    const trackInsights = insights(firstSummaries);
    const { rerender } = render(<TaggedArtistsList {...props({ trackInsights })} />);
    rowRenders.names = [];
    rerender(<TaggedArtistsList {...props({ trackInsights })} />);
    expect(rowRenders.names).toEqual([]);
  });

  it("calls the handlers from the latest render", async () => {
    const first = props({ trackInsights: insights(firstSummaries) });
    const { rerender } = render(<TaggedArtistsList {...first} />);
    const latest = props({ trackInsights: first.trackInsights });
    rerender(<TaggedArtistsList {...latest} />);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Show Artist 4 details" }));
    await user.click(screen.getByRole("button", { name: "Artist 4" }));
    await user.click(within(rowFor("Artist 4")).getByRole("button", { name: 'Filter artists by "House"' }));
    await user.click(within(rowFor("Song Artist 1")).getByRole("button", { name: "Ambient 2" }));

    expect(first.onSelectArtist).not.toHaveBeenCalled();
    expect(latest.onSelectArtist).toHaveBeenCalledWith("spotify:artist:4");
    expect(latest.onOpenArtist).toHaveBeenCalledWith("spotify:artist:4");
    expect(latest.onToggleTagFilter).toHaveBeenNthCalledWith(1, "house", "OR");
    expect(latest.onToggleTagFilter).toHaveBeenNthCalledWith(2, "ambient", "OR");
  });
});

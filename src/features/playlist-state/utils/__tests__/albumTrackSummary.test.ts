// @vitest-environment node
import { describe, expect, it } from "vitest";
import { AlbumTrackSummary, TagTaxonomy, TrackData } from "@/types/tagData";
import {
  buildAlbumTrackSummaries,
  formatTrackAverage,
  getAlbumProgress,
  hasTrackAnnotation,
  summarizeLibraryAlbums,
  summarizeTrackUris,
  withAlbumTrackLists,
} from "../albumTrackSummary";

const taxonomy: TagTaxonomy = {
  categoryOrder: ["genre"],
  categoriesById: {
    genre: { id: "genre", name: "Genre", subcategoryIds: ["style"] },
  },
  subcategoriesById: {
    style: {
      id: "style",
      name: "Style",
      categoryId: "genre",
      tagIds: ["ambient", "house", "techno"],
    },
  },
  tagsById: {
    ambient: { id: "ambient", name: "Ambient", subcategoryId: "style" },
    house: { id: "house", name: "House", subcategoryId: "style" },
    techno: { id: "techno", name: "Techno", subcategoryId: "style" },
  },
  customAccentsById: {},
  colorThemesById: {},
  ungroupedColorIds: [],
};

function track(overrides: Partial<TrackData>): TrackData {
  return {
    rating: 0,
    energy: 0,
    bpm: null,
    tagIds: [],
    albumUri: "spotify:album:one",
    ...overrides,
  };
}

describe("buildAlbumTrackSummaries", () => {
  it("summarizes the album's tagged tracks without changing them", () => {
    const tracks: Record<string, TrackData> = {
      one: track({
        rating: 4,
        energy: 7,
        tagIds: ["house", "house"],
        albumName: "Glass Horizons",
        artists: "Maya Fields, Guest Singer",
        albumImageUrl: "https://example.com/album.jpg",
        dateModified: 300,
      }),
      two: track({
        rating: 4.5,
        energy: 8,
        tagIds: ["house", "ambient"],
        artists: "Maya Fields",
        dateModified: 900,
      }),
      three: track({ tagIds: ["ambient"], artists: "Maya Fields", dateCreated: 500 }),
      four: track({ energy: 9, tagIds: ["deleted-tag"] }),
    };
    const original = structuredClone(tracks);

    const summary = buildAlbumTrackSummaries(tracks, taxonomy).get("spotify:album:one");

    expect(summary).toEqual({
      taggedTrackCount: 4,
      ratedTrackCount: 2,
      ratingAverage: 4.25,
      energyTrackCount: 3,
      energyAverage: 8,
      commonTags: [
        { tagId: "ambient", trackCount: 2, coverage: 0.5 },
        { tagId: "house", trackCount: 2, coverage: 0.5 },
      ],
      albumName: "Glass Horizons",
      artistName: "Maya Fields",
      imageUrl: "https://example.com/album.jpg",
      lastTaggedAt: 900,
    });
    expect(tracks).toEqual(original);
  });

  it("leaves averages empty until at least two tracks contribute", () => {
    const summary = buildAlbumTrackSummaries(
      {
        rated: track({ rating: 4.5 }),
        energetic: track({ energy: 7, tagIds: ["house"] }),
      },
      taxonomy,
    ).get("spotify:album:one");

    expect(summary).toMatchObject({
      taggedTrackCount: 2,
      ratedTrackCount: 1,
      ratingAverage: null,
      energyTrackCount: 1,
      energyAverage: null,
    });
  });

  it("ignores tracks that have no rating, energy, or known tag", () => {
    const summaries = buildAlbumTrackSummaries(
      {
        empty: track({}),
        deletedTagOnly: track({ tagIds: ["deleted-tag"] }),
        noAlbum: track({ albumUri: null, rating: 5 }),
      },
      taxonomy,
    );

    expect(summaries.size).toBe(0);
  });

  it("counts a tag as common from a quarter of the tagged tracks", () => {
    const albumTracks = (count: number) =>
      Object.fromEntries(
        Array.from({ length: count }, (_, index) => [
          String(index),
          track({ rating: 3, tagIds: index < 2 ? ["techno"] : [] }),
        ]),
      );

    expect(
      buildAlbumTrackSummaries(albumTracks(8), taxonomy).get("spotify:album:one")
        ?.commonTags,
    ).toEqual([{ tagId: "techno", trackCount: 2, coverage: 0.25 }]);
    expect(
      buildAlbumTrackSummaries(albumTracks(9), taxonomy).get("spotify:album:one")
        ?.commonTags,
    ).toEqual([]);
  });

  it("leaves common tags empty until at least two tracks have tags", () => {
    const singleTrack = buildAlbumTrackSummaries(
      { only: track({ tagIds: ["house", "techno"] }) },
      taxonomy,
    ).get("spotify:album:one");
    const oneTrackWithTags = buildAlbumTrackSummaries(
      {
        tagged: track({ tagIds: ["house"] }),
        ratedOnly: track({ rating: 4 }),
      },
      taxonomy,
    ).get("spotify:album:one");

    expect(singleTrack?.commonTags).toEqual([]);
    expect(oneTrackWithTags).toMatchObject({ taggedTrackCount: 2, commonTags: [] });
  });

  it("orders equally common tags by taxonomy order", () => {
    const summary = buildAlbumTrackSummaries(
      {
        one: track({ tagIds: ["techno", "ambient", "house"] }),
        two: track({ tagIds: ["house", "techno", "ambient"] }),
      },
      taxonomy,
    ).get("spotify:album:one");

    expect(summary?.commonTags.map((tag) => tag.tagId)).toEqual([
      "ambient",
      "house",
      "techno",
    ]);
  });
});

describe("getAlbumProgress", () => {
  it("measures tagged tracks against the album length", () => {
    expect(getAlbumProgress(9, 13)).toEqual({
      taggedTrackCount: 9,
      totalTrackCount: 13,
      ratio: 9 / 13,
      isComplete: false,
    });
    expect(getAlbumProgress(13, 13).isComplete).toBe(true);
  });

  it("caps progress when Spotify reports fewer tracks than were tagged", () => {
    expect(getAlbumProgress(14, 12)).toEqual({
      taggedTrackCount: 12,
      totalTrackCount: 12,
      ratio: 1,
      isComplete: true,
    });
  });

  it("has no ratio while the album length is unknown", () => {
    expect(getAlbumProgress(3, null)).toEqual({
      taggedTrackCount: 3,
      totalTrackCount: null,
      ratio: null,
      isComplete: false,
    });
    expect(getAlbumProgress(3, 0).ratio).toBeNull();
  });
});

describe("formatTrackAverage", () => {
  it("shows one decimal place", () => {
    expect(formatTrackAverage(4)).toBe("4.0");
    expect(formatTrackAverage(4.25)).toBe("4.3");
    expect(formatTrackAverage(6.666)).toBe("6.7");
  });
});

it("counts listed annotations with missing or different album details without rewriting the library", () => {
  const tracks = {
    one: track({ rating: 3.5, energy: 7, tagIds: ["house"], dateModified: 11 }),
    two: track({ rating: 3, energy: 6, tagIds: ["house"], dateModified: 12 }),
    three: track({ rating: 4, energy: 8, albumUri: null, tagIds: ["house"], dateModified: 13 }),
    four: track({ rating: 4, energy: 8, albumUri: "spotify:album:alternate", tagIds: ["house"], dateModified: 14 }),
    five: track({ rating: 4, energy: 7, albumUri: "spotify:album:alternate", tagIds: ["house"], dateModified: 15 }),
  };
  const original = structuredClone(tracks);
  const summary = buildAlbumTrackSummaries(tracks, taxonomy, { "spotify:album:one": ["one", "two", "three", "four", "five", "unrated", "one"] }).get("spotify:album:one")!;
  expect(summary).toMatchObject({ taggedTrackCount: 5, ratedTrackCount: 5, ratingAverage: 3.7, energyAverage: 7.2, totalTrackCount: 6 });
  expect(summary.commonTags).toEqual([{ tagId: "house", trackCount: 5, coverage: 1 }]);
  expect(tracks).toEqual(original);
});

it("retains saved tracks Spotify no longer lists in the displayed album and its total", () => {
  const tracks = { archived: track({ rating: 4, dateModified: 7 }), listed: track({ rating: 5 }) };
  const summary = buildAlbumTrackSummaries(tracks, taxonomy, { "spotify:album:one": ["listed", "unrated"] }).get("spotify:album:one")!;
  expect(summary).toMatchObject({ totalTrackCount: 3, taggedTrackCount: 2, ratingAverage: 4.5 });
});

describe("summaries with loaded album tracklists", () => {
  // The previous implementation, which summarized the whole library again for every loaded tracklist.
  function referenceSummaries(
    tracks: Record<string, TrackData>, membership: Readonly<Record<string, readonly string[]>>,
  ) {
    const albums = new Map<string, Set<string>>();
    Object.entries(tracks).forEach(([uri, data]) => {
      if (data.albumUri && hasTrackAnnotation(data, taxonomy)) {
        const members = albums.get(data.albumUri) ?? new Set<string>();
        members.add(uri);
        albums.set(data.albumUri, members);
      }
    });
    Object.entries(membership).forEach(([albumUri, uris]) => {
      const members = albums.get(albumUri) ?? new Set<string>();
      uris.forEach((uri) => members.add(uri));
      albums.set(albumUri, members);
    });
    const result = new Map<string, AlbumTrackSummary>();
    albums.forEach((uris, albumUri) => {
      const summary = summarizeTrackUris(tracks, taxonomy, uris);
      if (!summary.taggedTrackCount) return;
      if (membership[albumUri]) summary.totalTrackCount = uris.size;
      result.set(albumUri, summary);
    });
    return result;
  }

  function library(seed: number) {
    let state = seed;
    const random = () => {
      state = (state * 48_271) % 2_147_483_647;
      return state / 2_147_483_647;
    };
    const pick = <T,>(values: readonly T[]) => values[Math.floor(random() * values.length)];
    const tagIds = ["ambient", "house", "techno", "deleted-tag"];
    const tracks: Record<string, TrackData> = {};
    for (let index = 0; index < 400; index += 1) {
      tracks[`spotify:track:${index}`] = track({
        albumUri: random() < 0.05 ? null : `spotify:album:${Math.floor(random() * random() * 40)}`,
        albumName: random() < 0.8 ? `Album ${index % 7}` : undefined,
        albumImageUrl: random() < 0.7 ? `https://example.com/${index % 5}.jpg` : undefined,
        artists: pick(["Maya Fields", "Maya Fields, Guest", "Guest", "Other Band", ""]),
        rating: random() < 0.5 ? pick([1, 2.5, 3, 4, 4.5, 5]) : 0,
        energy: random() < 0.4 ? pick([2, 5, 9]) : 0,
        tagIds: random() < 0.6 ? Array.from({ length: Math.floor(random() * 4) }, () => pick(tagIds)) : [],
        dateModified: Math.floor(random() * 1_000_000),
      });
    }
    const uris = Object.keys(tracks);
    // Library albums, albums known only from their tracklist, songs not in the library, repeats.
    const membership: Record<string, readonly string[]> = {};
    for (const albumUri of ["spotify:album:3", "spotify:album:90", "spotify:album:0", "spotify:album:91", "spotify:album:17"]) {
      membership[albumUri] = [...Array.from({ length: 12 }, () => pick(uris)), "spotify:track:not-saved", pick(uris)];
    }
    membership["spotify:album:92"] = ["spotify:track:not-saved", "spotify:track:also-not-saved"];
    return { tracks, membership };
  }

  it("match summarizing the whole library with every tracklist, album for album and in order", () => {
    for (const seed of [7, 11, 1234, 99_991]) {
      const { tracks, membership } = library(seed);
      const libraryAlbums = summarizeLibraryAlbums(tracks, taxonomy);
      for (const loaded of [{}, Object.fromEntries(Object.entries(membership).slice(0, 2)), membership]) {
        const expected = [...referenceSummaries(tracks, loaded)];
        expect(expected.length).toBeGreaterThan(20);
        expect([...withAlbumTrackLists(libraryAlbums, loaded)]).toEqual(expected);
        expect([...buildAlbumTrackSummaries(tracks, taxonomy, loaded)]).toEqual(expected);
      }
    }
  });

  it("re-summarize only the album whose tracklist loaded", () => {
    const { tracks, membership } = library(42);
    const libraryAlbums = summarizeLibraryAlbums(tracks, taxonomy);
    const firstList = { "spotify:album:3": membership["spotify:album:3"] };
    const first = withAlbumTrackLists(libraryAlbums, firstList);
    const second = withAlbumTrackLists(libraryAlbums, { ...firstList, "spotify:album:0": membership["spotify:album:0"] });

    // Albums without a tracklist keep the library's summary object.
    let unchanged = 0;
    for (const [albumUri, summary] of libraryAlbums.summaries) {
      if (albumUri === "spotify:album:3" || albumUri === "spotify:album:0") continue;
      expect(first.get(albumUri)).toBe(summary);
      expect(second.get(albumUri)).toBe(summary);
      unchanged += 1;
    }
    expect(unchanged).toBeGreaterThan(20);
    // The album whose tracklist is unchanged isn't summarized again.
    expect(second.get("spotify:album:3")).toBe(first.get("spotify:album:3"));
    expect(second.get("spotify:album:0")).not.toBe(libraryAlbums.summaries.get("spotify:album:0"));
    expect(second.get("spotify:album:0")?.totalTrackCount).toBeGreaterThan(0);
  });
});

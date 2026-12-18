import { expect, it, vi } from "vitest";
import { buildArtistTrackSummaries } from "../artistTrackSummaries";
import { hasTrackAnnotation, summarizeTrackUris } from "@/features/playlist-state";
import type { TrackArtist } from "@/services/trackArtistIdentities";
import type { TrackData } from "@/types/tagData";
import { buildTaxonomyFromCategoryTree } from "@/utils/tagTaxonomy";

vi.mock("@/features/playlist-state", async (original) => {
  const actual = await original<typeof import("@/features/playlist-state")>();
  return { ...actual, summarizeTrackUris: vi.fn(actual.summarizeTrackUris) };
});

const taxonomy = buildTaxonomyFromCategoryTree([{ id: "cat_genre", name: "Genre", subcategories: [{ id: "sub_style", name: "Style", tags: [{ id: "tag_style", name: "Tag" }] }] }]);
const tracks = {
  a: { rating: 4, energy: 8, tagIds: ["tag_style"], bpm: null, artists: "Same Name", dateModified: 123 },
  b: { rating: 3, energy: 6, tagIds: [], bpm: null, artists: "Same Name, Guest", dateModified: 456 },
  c: { rating: 0, energy: 0, tagIds: ["tag_style"], bpm: null, artists: "Same Name", dateModified: 789 },
  d: { rating: 5, energy: 9, tagIds: [], bpm: null, artists: "Same Name", dateModified: 999 },
};
it("uses identities for namesakes and gives a collaboration one contribution per artist", () => {
  const original = structuredClone(tracks);
  const result = buildArtistTrackSummaries(tracks, taxonomy, {
    a: { artists: [{ uri: "spotify:artist:one", name: "Same Name" }] },
    b: { artists: [{ uri: "spotify:artist:one", name: "Same Name" }, { uri: "spotify:artist:guest", name: "Guest" }, { uri: "spotify:artist:guest", name: "Guest" }] },
    c: { artists: [{ uri: "spotify:artist:one", name: "Same Name" }] },
    d: { artists: [{ uri: "spotify:artist:two", name: "Same Name" }] },
  });
  expect(result.get("spotify:artist:one")).toMatchObject({ taggedTrackCount: 3, ratedTrackCount: 2, ratingAverage: 3.5, energyAverage: 7 });
  expect(result.get("spotify:artist:two")).toMatchObject({ taggedTrackCount: 1, ratedTrackCount: 1, ratingAverage: null });
  expect(result.get("spotify:artist:guest")).toMatchObject({ taggedTrackCount: 1, ratedTrackCount: 1 });
  expect(tracks).toEqual(original);
});
it("counts duplicate playlist songs once, excludes unrated tracks from averages, and handles empty lists", () => {
  expect(summarizeTrackUris(tracks, taxonomy, ["a", "b", "a", "c", "missing"]))
    .toMatchObject({ taggedTrackCount: 3, ratedTrackCount: 2, ratingAverage: 3.5, energyAverage: 7 });
  expect(summarizeTrackUris(tracks, taxonomy, ["a", "c"]).ratingAverage).toBeNull();
  expect(summarizeTrackUris(tracks, taxonomy, []).taggedTrackCount).toBe(0);
});

// The previous implementation, which summarized every artist again for each checked song.
function referenceSummaries(
  library: Record<string, TrackData>, identities: Readonly<Record<string, { artists: TrackArtist[] }>>,
) {
  const groups = new Map<string, { name: string; uris: Set<string> }>();
  Object.entries(library).forEach(([uri, track]) => {
    if (!hasTrackAnnotation(track, taxonomy)) return;
    identities[uri]?.artists.forEach((artist) => {
      const group = groups.get(artist.uri) ?? { name: artist.name, uris: new Set<string>() };
      group.uris.add(uri);
      groups.set(artist.uri, group);
    });
  });
  return new Map(Array.from(groups, ([uri, group]) => [uri, { ...summarizeTrackUris(library, taxonomy, group.uris), artistName: group.name }]));
}

function generatedLibrary(seed: number) {
  let state = seed;
  const random = () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
  const library: Record<string, TrackData> = {};
  const identities: Record<string, { artists: TrackArtist[] }> = {};
  for (let index = 0; index < 300; index += 1) {
    const uri = `spotify:track:${index}`;
    library[uri] = {
      rating: random() < 0.5 ? Math.ceil(random() * 10) / 2 : 0, energy: random() < 0.3 ? 5 : 0, bpm: null,
      tagIds: random() < 0.5 ? ["tag_style"] : random() < 0.1 ? ["deleted"] : [],
      artists: `Artist ${index % 9}`, albumName: `Album ${index % 13}`, dateModified: index * 7,
    };
    const artistCount = 1 + Math.floor(random() * random() * 3);
    identities[uri] = { artists: Array.from({ length: artistCount }, () => {
      const artist = Math.floor(random() * 25);
      // Namesakes: two artists share a name; the first one seen names the group.
      return { uri: `spotify:artist:${artist}`, name: `Artist ${artist % 20}` };
    }) };
  }
  return { library, identities };
}

it("matches summarizing every artist again, in order, while songs are being checked", () => {
  for (const seed of [3, 77, 4242]) {
    const { library, identities } = generatedLibrary(seed);
    const uris = Object.keys(identities);
    let previous: ReturnType<typeof buildArtistTrackSummaries> | undefined;
    // Songs' artists arrive a few at a time, as the Artists view checks them.
    for (const checked of [0, 1, 2, 40, 41, 150, 300]) {
      const known = Object.fromEntries(uris.slice(0, checked).map((uri) => [uri, identities[uri]]));
      const result = buildArtistTrackSummaries(library, taxonomy, known, previous);
      expect([...result]).toEqual([...referenceSummaries(library, known)]);
      expect([...buildArtistTrackSummaries(library, taxonomy, known)]).toEqual([...result]);
      previous = result;
    }
  }
});

it("summarizes again only the artists of a newly checked song", () => {
  const { library, identities } = generatedLibrary(9);
  const uris = Object.keys(identities);
  const before = Object.fromEntries(uris.slice(0, 200).map((uri) => [uri, identities[uri]]));
  const first = buildArtistTrackSummaries(library, taxonomy, before);
  const newSong = uris.slice(200).find((uri) => hasTrackAnnotation(library[uri], taxonomy))!;
  const changedArtists = new Set(identities[newSong].artists.map((artist) => artist.uri));
  vi.mocked(summarizeTrackUris).mockClear();

  const second = buildArtistTrackSummaries(library, taxonomy, { ...before, [newSong]: identities[newSong] }, first);

  expect(vi.mocked(summarizeTrackUris)).toHaveBeenCalledTimes(changedArtists.size);
  let kept = 0;
  for (const [artistUri, summary] of second) {
    if (changedArtists.has(artistUri)) expect(summary).not.toBe(first.get(artistUri));
    else { expect(summary).toBe(first.get(artistUri)); kept += 1; }
  }
  expect(kept).toBeGreaterThan(15);
  // A different library or taxonomy summarizes everything again.
  const edited = { ...library, [uris[0]]: { ...library[uris[0]], rating: 5 } };
  expect(buildArtistTrackSummaries(edited, taxonomy, before, first).get([...first.keys()][0])).not.toBe(first.get([...first.keys()][0]));
});

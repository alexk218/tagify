import type { AlbumTrackSummary, TagTaxonomy, TrackData } from "@/types/tagData";
import { hasTrackAnnotation, summarizeTrackUris } from "@/features/playlist-state";
import type { TrackArtist } from "@/services/trackArtistIdentities";
import { buildResolvedTagLookup } from "@/utils/tagTaxonomy";

export type ArtistTrackSummary = AlbumTrackSummary & { artistName: string };

// Rated or tagged songs in library order, read once per library and taxonomy.
const annotatedSongs = new WeakMap<Record<string, TrackData>, { taxonomy: TagTaxonomy; uris: string[] }>();
// The songs each summary was built from, so an unchanged artist keeps its summary.
const summarySources = new WeakMap<ArtistTrackSummary, { tracks: Record<string, TrackData>; taxonomy: TagTaxonomy; uris: string[] }>();

function annotatedTrackUris(tracks: Record<string, TrackData>, taxonomy: TagTaxonomy): string[] {
  const cached = annotatedSongs.get(tracks);
  if (cached?.taxonomy === taxonomy) return cached.uris;
  const uris = Object.keys(tracks).filter((uri) => hasTrackAnnotation(tracks[uri], taxonomy));
  annotatedSongs.set(tracks, { taxonomy, uris });
  return uris;
}

/**
 * Pass the previous result while artists are being checked: artists whose
 * songs are unchanged keep their summary object instead of being summarized
 * again for every newly checked song.
 */
export function buildArtistTrackSummaries(
  tracks: Record<string, TrackData>, taxonomy: TagTaxonomy,
  identities: Readonly<Record<string, { artists: TrackArtist[]; }>>,
  previous?: ReadonlyMap<string, ArtistTrackSummary>,
): Map<string, ArtistTrackSummary> {
  const groups = new Map<string, { name: string; uris: Set<string>; }>();
  annotatedTrackUris(tracks, taxonomy).forEach((uri) => {
    identities[uri]?.artists.forEach((artist) => {
      const group = groups.get(artist.uri) ?? { name: artist.name, uris: new Set<string>() };
      group.uris.add(uri);
      groups.set(artist.uri, group);
    });
  });
  let resolvedTags: ReturnType<typeof buildResolvedTagLookup> | undefined;
  return new Map(Array.from(groups, ([artistUri, group]): [string, ArtistTrackSummary] => {
    const uris = Array.from(group.uris);
    const reusable = previous?.get(artistUri);
    const source = reusable && summarySources.get(reusable);
    if (reusable && source && source.tracks === tracks && source.taxonomy === taxonomy &&
      reusable.artistName === group.name && source.uris.length === uris.length &&
      source.uris.every((uri, index) => uri === uris[index])) {
      return [artistUri, reusable];
    }
    resolvedTags ??= buildResolvedTagLookup(taxonomy);
    const summary = { ...summarizeTrackUris(tracks, taxonomy, uris, resolvedTags), artistName: group.name };
    summarySources.set(summary, { tracks, taxonomy, uris });
    return [artistUri, summary];
  }));
}

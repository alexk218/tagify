import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { AlbumTrackSummary, TagTaxonomy, TrackData } from "@/types/tagData";
import { albumTrackListsStore, EMPTY_ALBUM_TRACKS, type AlbumMembership, type AlbumTracksState } from "../services/albumTrackLists";
import { summarizeLibraryAlbums, withAlbumTrackLists } from "../utils/albumTrackSummary";
export type { AlbumMembership, AlbumTracksState } from "../services/albumTrackLists";

/** Changes only when an album's tracklist is loaded or replaced. */
export function useAlbumMembership(): AlbumMembership {
  return useSyncExternalStore(albumTrackListsStore.subscribe, albumTrackListsStore.getMembership);
}

/**
 * The same summaries as `buildAlbumTrackSummaries`. The library is summarized
 * once per change to the songs; each loaded tracklist then re-summarizes only
 * its own album.
 */
export function useAlbumTrackSummaries(
  tracks: Record<string, TrackData>, taxonomy: TagTaxonomy, membership: AlbumMembership,
): Map<string, AlbumTrackSummary> {
  const library = useMemo(() => summarizeLibraryAlbums(tracks, taxonomy), [tracks, taxonomy]);
  return useMemo(() => withAlbumTrackLists(library, membership), [library, membership]);
}

/** Requests are shared, including when details and a list mount together. */
export function useAlbumTrackListLookups(uris: string[]): void {
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      for (const uri of uris) {
        if (cancelled) break;
        await albumTrackListsStore.request(uri, false, true);
      }
    })();
    return () => { cancelled = true; };
  }, [uris]);
}

export function useAlbumTracks(albumUri: string): AlbumTracksState {
  const snapshot = useSyncExternalStore(albumTrackListsStore.subscribe, albumTrackListsStore.getSnapshot);
  useEffect(() => { void albumTrackListsStore.request(albumUri); }, [albumUri]);
  return snapshot[albumUri] ?? EMPTY_ALBUM_TRACKS;
}

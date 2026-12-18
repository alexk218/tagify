import { buildArtistTrackSummaries, type ArtistTrackSummary } from "../utils/artistTrackSummaries";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { TagTaxonomy, TrackData } from "@/types/tagData";
import { hasTrackAnnotation } from "@/features/playlist-state";
import { trackArtistIdentitiesStore } from "@/services/trackArtistIdentities";

const NO_SUMMARIES: ReadonlyMap<string, ArtistTrackSummary> = new Map();
const NO_SONGS = "[]";

/** Shown only on the Artists view, so the library isn't summarized while that view is closed. */
export function useArtistTrackInsights(tracks: Record<string, TrackData>, taxonomy: TagTaxonomy, enabled: boolean) {
  const visible = useRef(false);
  const generation = useRef(0);
  const identities = useSyncExternalStore(trackArtistIdentitiesStore.subscribe, trackArtistIdentitiesStore.getSnapshot);
  const check = useSyncExternalStore(trackArtistIdentitiesStore.subscribe, trackArtistIdentitiesStore.getCheckState);
  const requestKey = useMemo(() => !enabled ? NO_SONGS : JSON.stringify(Object.entries(tracks).filter(([uri, track]) =>
    uri.startsWith("spotify:track:") && hasTrackAnnotation(track, taxonomy)).map(([uri]) => uri).sort()), [tracks, taxonomy, enabled]);
  // Read once per change to the songs, not for every artist check that arrives.
  const requestUris = useMemo(() => JSON.parse(requestKey) as string[], [requestKey]);
  useEffect(() => {
    visible.current = enabled;
    if (!enabled) return;
    let cancelled = false;
    const shouldContinue = () => !cancelled && document.visibilityState !== "hidden";
    void trackArtistIdentitiesStore.check(requestUris, { automatic: true, shouldContinue });
    return () => { cancelled = true; visible.current = false; generation.current += 1; };
  }, [requestUris, enabled]);
  const retry = useCallback(() => {
    const current = generation.current;
    if (enabled) void trackArtistIdentitiesStore.check(requestUris, {
      shouldContinue: () => current === generation.current && visible.current && document.visibilityState !== "hidden",
    });
  }, [requestUris, enabled]);
  const pendingCount = useMemo(() => requestUris.filter((uri) => !identities[uri]).length, [requestUris, identities]);
  // Each checked song changes only its artists' summaries; the others keep theirs, so their rows don't re-render.
  const previousSummaries = useRef<ReadonlyMap<string, ArtistTrackSummary>>(NO_SUMMARIES);
  const summaries = useMemo(() => {
    if (!enabled) return NO_SUMMARIES;
    const next = buildArtistTrackSummaries(tracks, taxonomy, identities, previousSummaries.current);
    previousSummaries.current = next;
    return next;
  }, [tracks, taxonomy, identities, enabled]);
  return useMemo(() => ({ summaries, pendingCount, isChecking: check.isChecking, blockedUntil: check.blockedUntil, retry }), [summaries, pendingCount, check, retry]);
}
export type ArtistTrackInsights = ReturnType<typeof useArtistTrackInsights>;

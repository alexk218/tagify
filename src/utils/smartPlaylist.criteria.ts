import type { TagTaxonomy, TrackData } from "@/types/tagData";
import { SmartPlaylistFilterCriteria } from "@/types/smartPlaylist.types";
import { isCamelotKeyInRange, normalizeCamelotKey } from "@/utils/camelotKey";
import { camelotKeyListRule, compileTrackRules } from "@/utils/trackRules";

export function evaluateTrackMatchesCriteria(
  trackData: TrackData,
  criteria: SmartPlaylistFilterCriteria,
  taxonomy: TagTaxonomy | null,
): boolean {
  return compileTrackCriteria(criteria, taxonomy)(trackData);
}

/**
 * Prepares a playlist's rules once. Large libraries check every song against
 * every playlist, so per-song setup work adds up to seconds.
 */
export function compileTrackCriteria(
  criteria: SmartPlaylistFilterCriteria,
  taxonomy: TagTaxonomy | null,
): (trackData: TrackData) => boolean {
  const normalizedCamelotKeyFilters = (criteria.camelotKeyFilters ?? [])
    .map((key) => normalizeCamelotKey(key))
    .filter((key): key is string => key !== null);
  const camelotMin = criteria.camelotMinFilter ?? null;
  const camelotMax = criteria.camelotMaxFilter ?? null;

  const matchesTrackRules = compileTrackRules(
    criteria,
    {
      matchesCamelotKey: normalizedCamelotKeyFilters.length > 0
        ? camelotKeyListRule(normalizedCamelotKeyFilters)
        // Fallback for legacy saved playlists that used key ranges.
        : (camelotKey) => isCamelotKeyInRange(camelotKey, camelotMin, camelotMax),
      filtersRatings: (ratings) => ratings.length > 0,
      asksEveryRule: false,
    },
    taxonomy,
  );

  return (trackData) => matchesTrackRules(trackData, trackData.tagIds);
}

import { SmartPlaylistFilterCriteria } from "@/features/smart-playlists/model/smartPlaylist.types";
import { TagDataStructure, TagTaxonomy, TrackData } from "@/types/tagData";
import { compileTrackCriteria } from "./smartPlaylist.criteria";
import { applyTagChoice, smartPlaylistTagChoices } from "./smartPlaylist.tagChoices";
import { preferredRecordingCopies, recordingDisplayKeys } from "@/features/recording-reuse/utils/recordingLibrary";

function chooseNearestAllowedRating(
  currentRating: number,
  allowedRatings: number[],
): number {
  return [...allowedRatings].sort((left, right) => {
    const distanceDifference =
      Math.abs(left - currentRating) - Math.abs(right - currentRating);
    return distanceDifference !== 0 ? distanceDifference : left - right;
  })[0];
}

export function applySmartPlaylistCriteriaToTrack(
  trackData: TrackData,
  criteria: SmartPlaylistFilterCriteria,
  now: number,
  taxonomy: TagTaxonomy | null,
): TrackData {
  const choices = smartPlaylistTagChoices(trackData.tagIds, criteria, taxonomy);
  const nextTagIds = choices?.length === 1 ? applyTagChoice(trackData.tagIds, choices[0]) : trackData.tagIds;

  let rating = trackData.rating;
  const allowedRatings = Array.from(
    new Set((criteria.ratingFilters ?? []).filter(Number.isFinite)),
  );
  if (allowedRatings.length > 0 && !allowedRatings.includes(rating)) {
    rating = chooseNearestAllowedRating(rating, allowedRatings);
  }

  let energy = trackData.energy;
  if (
    criteria.energyMinFilter !== null &&
    energy < criteria.energyMinFilter
  ) {
    energy = criteria.energyMinFilter;
  }
  if (
    criteria.energyMaxFilter !== null &&
    energy > criteria.energyMaxFilter
  ) {
    energy = criteria.energyMaxFilter;
  }

  const changed =
    rating !== trackData.rating ||
    energy !== trackData.energy ||
    nextTagIds.length !== trackData.tagIds.length ||
    nextTagIds.some((tagId, index) => tagId !== trackData.tagIds[index]);

  if (!changed) {
    return trackData;
  }

  return {
    ...trackData,
    rating,
    energy,
    tagIds: nextTagIds,
    dateCreated: trackData.dateCreated || now,
    dateModified: now,
  };
}

export function findDuplicateTrackUris(trackUris: string[]): {
  occurrences: Map<string, number>;
  duplicateUris: Set<string>;
} {
  const occurrences = new Map<string, number>();
  const duplicateUris = new Set<string>();

  trackUris.forEach((trackUri) => {
    const count = occurrences.get(trackUri) || 0;
    occurrences.set(trackUri, count + 1);

    if (count > 0) {
      duplicateUris.add(trackUri);
    }
  });

  return {
    occurrences,
    duplicateUris,
  };
}

/**
 * Pass `recordingKeys` from `recordingDisplayKeys(tracks)` when checking several
 * playlists against the same library, so it is built once instead of per playlist.
 */
export function collectMatchingTrackUris(
  tracks: TagDataStructure["tracks"],
  criteria: SmartPlaylistFilterCriteria,
  taxonomy: TagTaxonomy | null,
  preferredUris: string[] = [],
  recordingKeys?: Map<string, string>,
): string[] {
  const matchesCriteria = compileTrackCriteria(criteria, taxonomy);
  const matchingTrackUris: string[] = [];

  for (const trackUri in tracks) {
    if (matchesCriteria(tracks[trackUri])) {
      matchingTrackUris.push(trackUri);
    }
  }

  const keys = recordingKeys ?? recordingDisplayKeys(tracks);
  const matching = new Set(matchingTrackUris);
  const preferred = preferredUris.filter(uri => matching.has(uri));
  // A copy already in the playlist stays; otherwise add the copy the person tagged, not
  // another release Tagify saved only because it is the same song.
  return preferredRecordingCopies([...new Set([...preferred, ...matchingTrackUris])], tracks, keys, new Set(preferred));
}

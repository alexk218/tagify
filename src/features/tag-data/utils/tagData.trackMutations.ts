import { TagDataStructure, TrackData, TrackTag } from "@/types/tagData";
import { normalizeCamelotKey } from "@/utils/camelotKey";
import { withMemberAudio } from "@/services/sync/SyncLocalState";
import type { TrackMetadata } from "../model/useTagData.types";
import { isSameTrackTag, isTrackEmpty } from "./tagData.helpers";

export interface CommitTrackMutationResult {
  nextData: TagDataStructure;
  finalTrackData: TrackData | null;
}

export function createInitialTrackData(
  now: number,
  bpm: number | null,
  metadata?: TrackMetadata,
  camelotKey?: string | null,
): TrackData {
  const normalizedCamelotKey = normalizeCamelotKey(camelotKey);

  return {
    rating: 0,
    energy: 0,
    bpm,
    ...(normalizedCamelotKey ? { camelotKey: normalizedCamelotKey } : {}),
    tagIds: [],
    dateCreated: now,
    dateModified: now,
    name: metadata?.name,
    artists: metadata?.artists,
    albumName: metadata?.albumName,
    albumUri: metadata?.albumUri,
    albumImageUrl: metadata?.albumImageUrl,
  };
}

export function withTrackMetadata(
  trackData: TrackData,
  metadata: TrackMetadata,
  _now: number,
): TrackData {
  return {
    ...trackData,
    name: trackData.name || metadata.name,
    artists: trackData.artists || metadata.artists,
    albumName: trackData.albumName || metadata.albumName,
    albumUri: trackData.albumUri || metadata.albumUri,
    albumImageUrl: trackData.albumImageUrl || metadata.albumImageUrl,
  };
}

/**
 * Sets a song's BPM. `source` says where the value came from: only a BPM the
 * member entered ("member") may be sent to Tagify Community; one Tagify read
 * from Spotify ("spotify") stays on this computer.
 */
export function withBpm(
  trackData: TrackData,
  bpm: number | null,
  now: number,
  source: "member" | "spotify" = "member",
): TrackData {
  return withMemberAudio({
    ...trackData,
    bpm,
    dateCreated: trackData.dateCreated || now,
    dateModified: now,
  }, { bpm: source === "member" });
}

export function withCamelotKey(
  trackData: TrackData,
  camelotKey: string | null,
  now: number,
): TrackData {
  const normalizedCamelotKey = normalizeCamelotKey(camelotKey);
  const nextTrackData: TrackData = {
    ...trackData,
    dateCreated: trackData.dateCreated || now,
    dateModified: now,
  };

  if (normalizedCamelotKey) {
    nextTrackData.camelotKey = normalizedCamelotKey;
  } else {
    delete nextTrackData.camelotKey;
  }

  // Only the person sets a key this way, so Tagify Community may receive it.
  return withMemberAudio(nextTrackData, { camelotKey: true });
}

/**
 * Fills BPM and key only where the song has none yet, keeping `dateModified`:
 * a lookup Tagify does on its own isn't an edit, so it must not move the song
 * in Last Updated sorting. Returns the same object when nothing was missing.
 */
export function withMissingAudioFeatures(
  trackData: TrackData,
  features: { bpm: number | null; camelotKey: string | null },
): TrackData {
  const fillBpm = trackData.bpm == null && features.bpm != null;
  const camelotKey = normalizeCamelotKey(features.camelotKey);
  const fillKey = normalizeCamelotKey(trackData.camelotKey) === null && camelotKey !== null;
  if (!fillBpm && !fillKey) return trackData;
  // Values read from Spotify stay on this computer: drop any stale member entry.
  return withMemberAudio({
    ...trackData,
    ...(fillBpm ? { bpm: features.bpm } : {}),
    ...(fillKey ? { camelotKey } : {}),
  } as TrackData, {});
}

export function withRating(
  trackData: TrackData,
  rating: number,
  now: number,
): TrackData {
  return {
    ...trackData,
    rating,
    dateCreated: trackData.dateCreated || now,
    dateModified: now,
  };
}

export function withEnergy(
  trackData: TrackData,
  energy: number,
  now: number,
): TrackData {
  return {
    ...trackData,
    energy,
    dateCreated: trackData.dateCreated || now,
    dateModified: now,
  };
}

export function withToggledTrackTag(
  trackData: TrackData,
  tag: TrackTag,
  now: number,
): TrackData {
  const existingTagIndex = trackData.tagIds.findIndex((trackTag) =>
    isSameTrackTag(trackTag, tag),
  );

  const updatedTags =
    existingTagIndex >= 0
      ? [
          ...trackData.tagIds.slice(0, existingTagIndex),
          ...trackData.tagIds.slice(existingTagIndex + 1),
        ]
      : [...trackData.tagIds, tag];

  return {
    ...trackData,
    tagIds: updatedTags,
    dateCreated: trackData.dateCreated || now,
    dateModified: now,
  };
}

/** Removes every tag from the song; rating, energy, BPM, key and notes stay. */
export function withClearedTrackTags(
  trackData: TrackData,
  now: number,
): TrackData {
  return {
    ...trackData,
    tagIds: [],
    dateCreated: trackData.dateCreated || now,
    dateModified: now,
  };
}

export function commitTrackMutation(
  currentData: TagDataStructure,
  trackUri: string,
  updatedTrackData: TrackData,
): CommitTrackMutationResult {
  if (isTrackEmpty(updatedTrackData)) {
    const { [trackUri]: _removedTrack, ...remainingTracks } = currentData.tracks;
    return {
      nextData: {
        ...currentData,
        tracks: remainingTracks,
      },
      finalTrackData: null,
    };
  }

  return {
    nextData: {
      ...currentData,
      tracks: {
        ...currentData.tracks,
        [trackUri]: updatedTrackData,
      },
    },
    finalTrackData: updatedTrackData,
  };
}

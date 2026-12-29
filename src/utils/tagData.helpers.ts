import {
  ArtistData,
  TagDataStructure,
  TagTaxonomy,
  PlaylistData,
  TrackData,
  TrackTag,
} from "@/types/tagData";
import { normalizeCamelotKey } from "@/utils/camelotKey";

function isSameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object") return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const leftKeys = Object.keys(left).filter((key) => (left as Record<string, unknown>)[key] !== undefined);
  const rightKeys = Object.keys(right).filter((key) => (right as Record<string, unknown>)[key] !== undefined);
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key) => isSameValue((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key]));
}

/**
 * Whether two saved copies of a song say the same thing, so the page can skip showing one again.
 * Every field counts (album, length, release dates and song matching included): a change to any of
 * them has to reach the page.
 */
export function areTrackDataEqual(
  currentTrack: TrackData,
  incomingTrack: TrackData,
): boolean {
  if (normalizeCamelotKey(currentTrack.camelotKey) !== normalizeCamelotKey(incomingTrack.camelotKey)) {
    return false;
  }
  return isSameValue(
    { ...currentTrack, camelotKey: undefined },
    { ...incomingTrack, camelotKey: undefined },
  );
}

/**
 * No rating, energy or tags saved. Looks at nothing else: a song's links to its other releases
 * don't count here (see isTrackEmpty), and only exact zeros do, so a missing value isn't "none".
 */
export function hasNoRatingEnergyOrTags(
  record: Pick<TrackData | PlaylistData | ArtistData, "rating" | "energy" | "tagIds">,
): boolean {
  return record.rating === 0 && record.energy === 0 && record.tagIds.length === 0;
}

export function isTrackEmpty(trackData: TrackData): boolean {
  return (
    !trackData.recordingGroupId &&
    !trackData.recordingReuseDisabled &&
    hasNoRatingEnergyOrTags(trackData)
  );
}

export function isPlaylistEmpty(playlistData: PlaylistData): boolean {
  return hasNoRatingEnergyOrTags(playlistData);
}

export function isArtistEmpty(artistData: ArtistData): boolean {
  return hasNoRatingEnergyOrTags(artistData);
}

export function isSameTrackTag(left: TrackTag, right: TrackTag): boolean {
  return left === right;
}

/**
 * Takes tags off a tag list, then adds tags to it. The rest keep their order, added tags go at the
 * end, and one already there isn't added again. Every copy of a removed tag goes (a tag listed twice
 * only loses one copy when it's toggled on the Tagify page, so that single-tag toggle doesn't use
 * this; the page's multi-select edits do, through bulk edits).
 */
export function withTagChanges(
  tagIds: readonly TrackTag[],
  toRemove: readonly TrackTag[],
  toAdd: readonly TrackTag[],
): TrackTag[] {
  const next = tagIds.filter((tagId) => !toRemove.includes(tagId));
  for (const tagId of toAdd) if (!next.includes(tagId)) next.push(tagId);
  return next;
}

/**
 * Takes removed tags off the records that have them. Records without those
 * tags are returned as they are, so saving a tag change only rewrites the
 * records it affects. Records left with nothing on them are removed.
 */
export function withoutRemovedTags<T extends { tagIds: string[] }>(
  records: Record<string, T>,
  removedTagIds: Set<string>,
  isEmpty: (record: T) => boolean,
): Record<string, T> {
  if (removedTagIds.size === 0) return records;
  let result = records;
  for (const [uri, record] of Object.entries(records)) {
    if (!record.tagIds.some((tagId) => removedTagIds.has(tagId))) continue;
    if (result === records) result = { ...records };
    const updated = { ...record, tagIds: record.tagIds.filter((tagId) => !removedTagIds.has(tagId)) };
    if (isEmpty(updated)) delete result[uri];
    else result[uri] = updated;
  }
  return result;
}

export function keepPlaylistsWithValidTags(
  playlists: TagDataStructure["playlists"],
  validTagIds: Set<string>,
): Record<string, PlaylistData> {
  const updatedPlaylists: Record<string, PlaylistData> = {};

  Object.entries(playlists).forEach(([uri, playlistData]) => {
    const validTags = playlistData.tagIds.filter((tagId) =>
      validTagIds.has(tagId),
    );

    const updatedPlaylistData: PlaylistData = {
      ...playlistData,
      tagIds: validTags,
    };

    if (!isPlaylistEmpty(updatedPlaylistData)) {
      updatedPlaylists[uri] = updatedPlaylistData;
    }
  });

  return updatedPlaylists;
}

export function keepArtistsWithValidTags(
  artists: TagDataStructure["artists"],
  validTagIds: Set<string>,
): Record<string, ArtistData> {
  const updatedArtists: Record<string, ArtistData> = {};

  Object.entries(artists).forEach(([uri, artistData]) => {
    const validTags = artistData.tagIds.filter((tagId) => validTagIds.has(tagId));

    const updatedArtistData: ArtistData = {
      ...artistData,
      tagIds: validTags,
    };

    if (!isArtistEmpty(updatedArtistData)) {
      updatedArtists[uri] = updatedArtistData;
    }
  });

  return updatedArtists;
}

export function findTagNameInTaxonomy(
  taxonomy: TagTaxonomy,
  tagId: string,
): string {
  return taxonomy.tagsById[tagId]?.name || "";
}

import { ArtistData, PlaylistData, TagDataStructure } from "@/types/tagData";

/**
 * The edits that work the same on a playlist, an album and an artist. Creating a record and
 * filling in its details differ, so those stay in tagData.playlistMutations.ts and
 * tagData.artistMutations.ts. Albums are saved under "playlists".
 */
export type EntityRecordsKey = "playlists" | "artists";
export type EntityRecord<K extends EntityRecordsKey> = TagDataStructure[K][string];

export function withEntityRating<T extends PlaylistData | ArtistData>(
  record: T,
  rating: number,
  now: number,
): T {
  return {
    ...record,
    rating,
    dateCreated: record.dateCreated || now,
    dateModified: now,
  };
}

export function withEntityEnergy<T extends PlaylistData | ArtistData>(
  record: T,
  energy: number,
  now: number,
): T {
  return {
    ...record,
    energy,
    dateCreated: record.dateCreated || now,
    dateModified: now,
  };
}

export function withToggledEntityTag<T extends PlaylistData | ArtistData>(
  record: T,
  tagId: string,
  now: number,
): T {
  const existingTagIndex = record.tagIds.indexOf(tagId);
  const updatedTags =
    existingTagIndex >= 0
      ? [
          ...record.tagIds.slice(0, existingTagIndex),
          ...record.tagIds.slice(existingTagIndex + 1),
        ]
      : [...record.tagIds, tagId];

  return {
    ...record,
    tagIds: updatedTags,
    dateCreated: record.dateCreated || now,
    dateModified: now,
  };
}

/** Puts an edited record in the library, or takes it out when nothing is left on it. */
export function commitEntityMutation<K extends EntityRecordsKey>(
  currentData: TagDataStructure,
  recordsKey: K,
  uri: string,
  updatedRecord: EntityRecord<K>,
  isEmpty: (record: EntityRecord<K>) => boolean,
): { nextData: TagDataStructure; finalRecord: EntityRecord<K> | null } {
  if (isEmpty(updatedRecord)) {
    const { [uri]: _removedRecord, ...remainingRecords } = currentData[recordsKey];
    return {
      nextData: {
        ...currentData,
        [recordsKey]: remainingRecords,
      },
      finalRecord: null,
    };
  }

  return {
    nextData: {
      ...currentData,
      [recordsKey]: {
        ...currentData[recordsKey],
        [uri]: updatedRecord,
      },
    },
    finalRecord: updatedRecord,
  };
}

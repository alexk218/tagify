import type { TrackData } from "@/types/tagData";

export interface LibrarySongCounts {
  /** The most songs any one tag is on (a tag listed twice on a song counts once). */
  mostSongsOnOneTag: number;
  /** Songs with a rating or an energy. */
  ratedTrackCount: number;
}

const NO_TAGS: readonly string[] = [];

/** Both counts in one pass over the library, without building a set per song. */
export function librarySongCounts(tracks: Record<string, Pick<TrackData, "tagIds" | "rating" | "energy">>): LibrarySongCounts {
  const songsPerTag = new Map<string, number>();
  let mostSongsOnOneTag = 0;
  let ratedTrackCount = 0;
  for (const track of Object.values(tracks)) {
    if (track.rating > 0 || track.energy > 0) ratedTrackCount += 1;
    const tagIds = track.tagIds || NO_TAGS;
    for (let index = 0; index < tagIds.length; index += 1) {
      const tagId = tagIds[index];
      if (tagIds.indexOf(tagId) !== index) continue; // listed earlier on this song
      const songs = (songsPerTag.get(tagId) ?? 0) + 1;
      songsPerTag.set(tagId, songs);
      if (songs > mostSongsOnOneTag) mostSongsOnOneTag = songs;
    }
  }
  return { mostSongsOnOneTag, ratedTrackCount };
}

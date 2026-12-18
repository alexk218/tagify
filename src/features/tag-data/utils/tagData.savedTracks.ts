import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import type { TagDataStructure, TrackData } from "@/types/tagData";
import { TAG_DATA_SCHEMA_VERSION } from "@/utils/tagTaxonomy";
import { normalizeTagDataStructure } from "./tagData.schema";
import { sameTaxonomy } from "./tagData.taxonomyMerge";

/** Songs in the order a whole-library read lists them (IndexedDB key order). */
function inStoredOrder(tracks: Record<string, TrackData>): Record<string, TrackData> {
  const uris = Object.keys(tracks);
  for (let index = 1; index < uris.length; index += 1) {
    if (uris[index - 1] > uris[index]) return Object.fromEntries(uris.sort().map((uri) => [uri, tracks[uri]]));
  }
  return tracks;
}

/**
 * Reads only songs known to have changed, plus every song linked with them as
 * the same recording, and returns `base` with those songs as a whole-library
 * read would show them (the same normalizing, linked-release checks and saved
 * dates), in the same order. Resolves with null when only a whole-library read
 * can tell: a song was removed, or tags and folders changed meanwhile.
 * Pass the result to showSavedLibrary like a whole-library read.
 */
export async function readSavedTracks(base: TagDataStructure, uris: readonly string[]): Promise<TagDataStructure | null> {
  if (!uris.length) return null;
  const taxonomy = await indexedDBStorage.getTaxonomy();
  const changed = await indexedDBStorage.getRecordingTracks([...uris]);
  // Songs linked as one recording are checked together, as a whole-library
  // read does, so every song in the same groups is read too.
  const groups = new Set<string>();
  for (const uri of uris) {
    if (base.tracks[uri] && !changed[uri]) return null;
    for (const record of [changed[uri], base.tracks[uri]]) if (record?.recordingGroupId) groups.add(record.recordingGroupId);
  }
  const members = groups.size ? await indexedDBStorage.getRecordingGroupTracksStrict([...groups]) : {};
  if (groups.size && Object.entries(base.tracks).some(([uri, track]) =>
    track.recordingGroupId && groups.has(track.recordingGroupId) && !members[uri] && !changed[uri])) return null;
  const stored = { ...changed, ...members };

  const normalized = normalizeTagDataStructure({ schemaVersion: TAG_DATA_SCHEMA_VERSION, taxonomy, tracks: stored });
  if (!sameTaxonomy(base.taxonomy, normalized.taxonomy)) return null;
  // A saved date is kept exactly as stored, as a whole-library read keeps it.
  for (const [uri, record] of Object.entries(stored)) {
    if (record.dateModified !== undefined && normalized.tracks[uri]) normalized.tracks[uri].dateModified = record.dateModified;
  }
  return { ...base, taxonomy: normalized.taxonomy, tracks: inStoredOrder({ ...base.tracks, ...normalized.tracks }) };
}

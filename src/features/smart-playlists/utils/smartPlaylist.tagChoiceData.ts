import { indexedDBStorage } from "@/services/storage/IndexedDBStorageService";
import { storageService } from "@/services/storage/StorageService";
import { normalizeTagDataStructure } from "@/features/tag-data";
import type { TagDataStructure } from "@/types/tagData";
import { TAG_DATA_SCHEMA_VERSION } from "@/utils/tagTaxonomy";
import { loadSmartPlaylistsFromStorage } from "./smartPlaylist.storage";

/**
 * What the Smart Playlist tag-choice dialog shows: the Smart Playlists, the
 * saved tags, and only the songs waiting for a choice, each as a whole-library
 * read shows it. Null when no active Smart Playlist has a song waiting.
 */
export async function loadTagChoiceData(): Promise<TagDataStructure | null> {
  const smartPlaylists = await loadSmartPlaylistsFromStorage();
  const uris = [...new Set(smartPlaylists.flatMap((playlist) => playlist.isActive ? playlist.pendingTagChoices ?? [] : []))];
  if (!uris.length) return null;
  if (!storageService.isReady()) throw new Error("Your saved Tagify details are still loading. Please try again.");
  const [taxonomy, tracks] = await Promise.all([indexedDBStorage.getTaxonomy(), indexedDBStorage.getRecordingTracks(uris)]);
  return { ...normalizeTagDataStructure({ schemaVersion: TAG_DATA_SCHEMA_VERSION, taxonomy, tracks }), smartPlaylists };
}

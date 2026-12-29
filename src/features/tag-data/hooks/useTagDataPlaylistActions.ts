import { spotifyApiService } from "@/services/SpotifyApiService";
import { createInitialPlaylistData, withPlaylistMetadata } from "../utils/tagData.playlistMutations";
import { isPlaylistEmpty, keepPlaylistsWithValidTags } from "../utils/tagData.helpers";
import type { PlaylistMetadata } from "../model/useTagData.types";
import {
  useTagDataEntityActions,
  type EntitySide,
  type UseTagDataEntityActionsOptions,
} from "./useTagDataEntityActions";

function normalizePlaylistUri(playlistUriOrId: string): string {
  return spotifyApiService.normalizePlaylistUri(playlistUriOrId);
}

function needsPlaylistMetadataHydration(
  playlistUri: string,
  playlistData: { name?: string; imageUrl?: string | null; trackCount?: number | null },
): boolean {
  if (playlistUri.startsWith("spotify:album:")) {
    return (
      !playlistData.name ||
      playlistData.name === "Unknown Album" ||
      !playlistData.imageUrl
    );
  }

  return (
    !playlistData.name ||
    playlistData.name === "Unknown Playlist" ||
    playlistData.trackCount === undefined
  );
}

async function getPlaylistMetadata(playlistUriOrId: string, background = false): Promise<PlaylistMetadata | null> {
  const metadata = await spotifyApiService.getPlaylistMetadata(playlistUriOrId, { priority: background ? "background" : "foreground" });
  if (!metadata) {
    return null;
  }

  return {
    name: metadata.name,
    ownerName: metadata.ownerName,
    imageUrl: metadata.imageUrl,
    description: metadata.description,
    trackCount: metadata.trackCount,
    snapshotId: metadata.snapshotId,
  };
}

const PLAYLIST_SIDE: EntitySide<"playlists", PlaylistMetadata> = {
  recordsKey: "playlists",
  normalizeUri: normalizePlaylistUri,
  lookupMetadata: getPlaylistMetadata,
  needsMetadata: needsPlaylistMetadataHydration,
  createInitial: createInitialPlaylistData,
  withMetadata: withPlaylistMetadata,
  isEmpty: isPlaylistEmpty,
  keepWithValidTags: keepPlaylistsWithValidTags,
};

export function useTagDataPlaylistActions(options: UseTagDataEntityActionsOptions) {
  const actions = useTagDataEntityActions(PLAYLIST_SIDE, options);

  return {
    addTagPlaylist: actions.addTag,
    addTagsPlaylist: actions.addTags,
    toggleTagPlaylist: actions.toggleTag,
    setPlaylistRating: actions.setRating,
    setPlaylistEnergy: actions.setEnergy,
    refreshPlaylistMetadata: actions.refreshMetadata,
    prunePlaylistsForTaxonomy: actions.pruneForTaxonomy,
    findPlaylistTagName: actions.findTagName,
  };
}

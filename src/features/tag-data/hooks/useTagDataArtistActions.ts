import { spotifyApiService } from "@/services/SpotifyApiService";
import { ArtistData } from "@/types/tagData";
import { createInitialArtistData, withArtistMetadata } from "../utils/tagData.artistMutations";
import { isArtistEmpty, keepArtistsWithValidTags } from "../utils/tagData.helpers";
import type { ArtistMetadata } from "../model/useTagData.types";
import {
  useTagDataEntityActions,
  type EntitySide,
  type UseTagDataEntityActionsOptions,
} from "./useTagDataEntityActions";

function normalizeArtistUri(artistUriOrId: string): string {
  return spotifyApiService.normalizeArtistUri(artistUriOrId);
}

function needsArtistMetadataHydration(
  _artistUri: string,
  artistData: ArtistData,
): boolean {
  return !artistData.name || artistData.name === "Unknown Artist" || artistData.imageUrl === undefined;
}

async function getArtistMetadata(artistUriOrId: string, background = false): Promise<ArtistMetadata | null> {
  const metadata = await spotifyApiService.getArtistMetadata(artistUriOrId, { priority: background ? "background" : "foreground" });
  if (!metadata) {
    return null;
  }

  return {
    name: metadata.name,
    imageUrl: metadata.imageUrl,
    followerCount: metadata.followerCount,
    genres: metadata.genres,
  };
}

const ARTIST_SIDE: EntitySide<"artists", ArtistMetadata> = {
  recordsKey: "artists",
  normalizeUri: normalizeArtistUri,
  lookupMetadata: getArtistMetadata,
  needsMetadata: needsArtistMetadataHydration,
  createInitial: createInitialArtistData,
  withMetadata: withArtistMetadata,
  isEmpty: isArtistEmpty,
  keepWithValidTags: keepArtistsWithValidTags,
};

export function useTagDataArtistActions(options: UseTagDataEntityActionsOptions) {
  const actions = useTagDataEntityActions(ARTIST_SIDE, options);

  return {
    addTagArtist: actions.addTag,
    addTagsArtist: actions.addTags,
    toggleTagArtist: actions.toggleTag,
    setArtistRating: actions.setRating,
    setArtistEnergy: actions.setEnergy,
    refreshArtistMetadata: actions.refreshMetadata,
    pruneArtistsForTaxonomy: actions.pruneForTaxonomy,
    findArtistTagName: actions.findTagName,
  };
}

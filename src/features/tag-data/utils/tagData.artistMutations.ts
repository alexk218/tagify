import { ArtistData } from "@/types/tagData";
import type { ArtistMetadata } from "../model/useTagData.types";

export function createInitialArtistData(
  now: number,
  metadata?: ArtistMetadata | null,
): ArtistData {
  return {
    rating: 0,
    energy: 0,
    tagIds: [],
    dateCreated: now,
    dateModified: now,
    name: metadata?.name,
    imageUrl: metadata?.imageUrl ?? null,
    followerCount: metadata?.followerCount ?? null,
    genres: metadata?.genres || [],
  };
}

export function withArtistMetadata(
  artistData: ArtistData,
  metadata: ArtistMetadata,
  _now: number,
): ArtistData {
  return {
    ...artistData,
    name: metadata.name || artistData.name,
    imageUrl: metadata.imageUrl ?? artistData.imageUrl ?? null,
    followerCount: metadata.followerCount ?? artistData.followerCount ?? null,
    genres: metadata.genres.length > 0 ? metadata.genres : artistData.genres || [],
  };
}

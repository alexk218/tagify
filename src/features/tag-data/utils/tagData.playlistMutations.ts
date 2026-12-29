import { PlaylistData } from "@/types/tagData";
import type { PlaylistMetadata } from "../model/useTagData.types";

export function createInitialPlaylistData(
  now: number,
  metadata?: PlaylistMetadata | null,
): PlaylistData {
  return {
    rating: 0,
    energy: 0,
    tagIds: [],
    dateCreated: now,
    dateModified: now,
    name: metadata?.name,
    ownerName: metadata?.ownerName ?? null,
    imageUrl: metadata?.imageUrl ?? null,
    description: metadata?.description ?? null,
    trackCount: metadata?.trackCount ?? null,
    snapshotId: metadata?.snapshotId ?? null,
  };
}

export function withPlaylistMetadata(
  playlistData: PlaylistData,
  metadata: PlaylistMetadata,
  _now: number,
): PlaylistData {
  return {
    ...playlistData,
    name: metadata.name || playlistData.name,
    ownerName: metadata.ownerName ?? playlistData.ownerName ?? null,
    imageUrl: metadata.imageUrl ?? playlistData.imageUrl ?? null,
    description: metadata.description ?? playlistData.description ?? null,
    trackCount: metadata.trackCount ?? playlistData.trackCount ?? null,
    snapshotId: metadata.snapshotId ?? playlistData.snapshotId ?? null,
  };
}

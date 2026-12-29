import { act, renderHook } from "@testing-library/react";
import { useCallback, useRef, useState, type SetStateAction } from "react";
import { vi } from "vitest";
import { spotifyApiService } from "@/services/SpotifyApiService";
import type { ArtistData, PlaylistData, TagDataStructure, TagTaxonomy } from "@/types/tagData";
import { buildTaxonomyFromCategoryTree, TAG_DATA_SCHEMA_VERSION } from "@/utils/tagTaxonomy";
import type { ArtistMetadata, PlaylistMetadata } from "../../model/useTagData.types";
import { useTagDataArtistActions } from "../useTagDataArtistActions";
import { useTagDataPlaylistActions } from "../useTagDataPlaylistActions";

/**
 * The playlist hook (which also edits albums) and the artist hook, behind the same names, so one
 * test can run on both. Every call goes through the real hook. Invented music only.
 */
export type EntityRecord = PlaylistData & ArtistData;
export type EntityDetails = PlaylistMetadata & ArtistMetadata;
type Options = Parameters<typeof useTagDataPlaylistActions>[0];

export interface EntityActions {
  addTag(uri: string, tagId: string, details?: EntityDetails): void;
  addTags(uri: string, tagIds: readonly string[], details?: EntityDetails): void;
  toggleTag(uri: string, tagId: string, details?: EntityDetails): Promise<void>;
  setRating(uri: string, rating: number, details?: EntityDetails): Promise<void>;
  setEnergy(uri: string, energy: number, details?: EntityDetails): Promise<void>;
  refresh(uri: string): Promise<EntityRecord | null>;
  prune(taxonomy: TagTaxonomy): void;
  findTagName(tagId: string): string;
}

type Hooks = { playlist: ReturnType<typeof useTagDataPlaylistActions>; artist: ReturnType<typeof useTagDataArtistActions> };
/** What the page's own useTagData gives out: every action but prune. */
type PageActions = Omit<Hooks["playlist"], "prunePlaylistsForTaxonomy"> & Omit<Hooks["artist"], "pruneArtistsForTaxonomy">;

export const playlistActions = (from: Omit<Hooks["playlist"], "prunePlaylistsForTaxonomy">): Omit<EntityActions, "prune"> => ({
  addTag: from.addTagPlaylist, addTags: from.addTagsPlaylist, toggleTag: from.toggleTagPlaylist,
  setRating: from.setPlaylistRating, setEnergy: from.setPlaylistEnergy,
  refresh: from.refreshPlaylistMetadata as EntityActions["refresh"], findTagName: from.findPlaylistTagName,
});
export const artistActions = (from: Omit<Hooks["artist"], "pruneArtistsForTaxonomy">): Omit<EntityActions, "prune"> => ({
  addTag: from.addTagArtist, addTags: from.addTagsArtist, toggleTag: from.toggleTagArtist,
  setRating: from.setArtistRating, setEnergy: from.setArtistEnergy,
  refresh: from.refreshArtistMetadata as EntityActions["refresh"], findTagName: from.findArtistTagName,
});

const usePlaylistSide = (options: Options): EntityActions => {
  const actions = useTagDataPlaylistActions(options);
  return { ...playlistActions(actions), prune: actions.prunePlaylistsForTaxonomy };
};
const useArtistSide = (options: Options): EntityActions => {
  const actions = useTagDataArtistActions(options);
  return { ...artistActions(actions), prune: actions.pruneArtistsForTaxonomy };
};

export interface Side {
  kind: "playlist" | "album" | "artist";
  records: "playlists" | "artists";
  uri: string;
  otherUri: string;
  useActions: (options: Options) => EntityActions;
  onPage: (page: PageActions) => Omit<EntityActions, "prune">;
  lookup: "getPlaylistMetadata" | "getArtistMetadata";
  /** Everything Spotify can say about the item. */
  details: EntityDetails;
  /** A second, different answer. */
  otherDetails: EntityDetails;
  /** What a new record holds before anything is known about the item. */
  noDetails: Partial<EntityRecord>;
}

const playlistSide = {
  records: "playlists", useActions: usePlaylistSide, onPage: playlistActions, lookup: "getPlaylistMetadata",
  noDetails: { name: undefined, ownerName: null, imageUrl: null, description: null, trackCount: null, snapshotId: null },
} as const;
const playlistDetails = (name: string, more: Partial<PlaylistMetadata> = {}) => ({
  name, ownerName: "Made-Up Curator", imageUrl: "https://images.example/lantern", description: "Invented for this test", trackCount: 12, snapshotId: "snapshot-1", ...more,
}) as EntityDetails;
const artistDetails = (name: string, more: Partial<ArtistMetadata> = {}) => ({
  name, imageUrl: "https://images.example/tidewell", followerCount: 34, genres: ["invented wave"], ...more,
}) as EntityDetails;

export const PLAYLIST: Side = {
  ...playlistSide, kind: "playlist", uri: "spotify:playlist:0InventedPlaylist00001", otherUri: "spotify:playlist:0InventedPlaylist00002",
  details: playlistDetails("Lantern Evenings"), otherDetails: playlistDetails("Lantern Mornings", { trackCount: 13, snapshotId: "snapshot-2" }),
};
export const ALBUM: Side = {
  ...playlistSide, kind: "album", uri: "spotify:album:0InventedAlbum00000001", otherUri: "spotify:album:0InventedAlbum00000002",
  details: playlistDetails("Paper Harbor", { description: null, snapshotId: null }),
  otherDetails: playlistDetails("Paper Harbor (Second Pressing)", { description: null, snapshotId: null, trackCount: 13 }),
};
export const ARTIST: Side = {
  records: "artists", useActions: useArtistSide, onPage: artistActions, lookup: "getArtistMetadata",
  noDetails: { name: undefined, imageUrl: null, followerCount: null, genres: [] },
  kind: "artist", uri: "spotify:artist:0InventedArtist0000001", otherUri: "spotify:artist:0InventedArtist0000002",
  details: artistDetails("The Tidewell Pretenders"), otherDetails: artistDetails("Tidewell", { followerCount: 35, genres: ["invented drift"] }),
};
export const SIDES = [PLAYLIST, ALBUM, ARTIST];

export const taxonomyOf = (...names: string[]) => buildTaxonomyFromCategoryTree([
  { id: "cat_weather", name: "Weather", subcategories: [{ id: "sub_sky", name: "Sky", tags: names.map((name) => ({ id: `tag_${name.toLowerCase()}`, name })) }] },
]);
export const SONG_URI = "spotify:track:0InventedSong000000001";
export const libraryOf = (parts: Partial<TagDataStructure> = {}): TagDataStructure => ({
  schemaVersion: TAG_DATA_SCHEMA_VERSION,
  taxonomy: taxonomyOf("Gale", "Mist", "Squall"),
  tracks: { [SONG_URI]: { name: "Slow Kindling", artists: "Made-Up Artist", rating: 3, energy: 4, bpm: 120, tagIds: ["tag_gale"], dateCreated: 10, dateModified: 11 } },
  playlists: {}, artists: {}, ...parts,
});
export const recordsOf = (side: Side, data: TagDataStructure) => data[side.records] as Record<string, EntityRecord>;
export const libraryWith = (side: Side, records: Record<string, Partial<EntityRecord>>): TagDataStructure => libraryOf({ [side.records]: records });

/** Spotify's answers, given by the test when it chooses to. */
export function spotifyAnswers(side: Side) {
  const waiting: Array<{ resolve: (details: EntityDetails | null) => void; reject: (error: unknown) => void }> = [];
  const lookup = vi.spyOn(spotifyApiService, side.lookup).mockImplementation((() =>
    new Promise((resolve, reject) => { waiting.push({ resolve: resolve as never, reject }); })) as never);
  return {
    lookup,
    answer: (details: EntityDetails | null, index = 0) => act(async () => { waiting[index].resolve(details); }),
    fail: (error: unknown, index = 0) => act(async () => { waiting[index].reject(error); }),
  };
}

/** Runs one side's hook over a library kept in React state and in the ref, as useTagData keeps it. */
export function openSide(side: Side, initial: TagDataStructure = libraryOf()) {
  /** Every library handed to setTagData, in order. A change made from React's own copy (prune) is counted instead. */
  const commits: TagDataStructure[] = [];
  let updaters = 0;
  const { result, rerender, unmount } = renderHook(() => {
    const [tagData, setState] = useState(initial);
    const latest = useRef(initial);
    const setTagData = useCallback((next: SetStateAction<TagDataStructure>) => {
      if (typeof next === "function") updaters += 1;
      else commits.push(next);
      setState(next);
    }, []);
    return { actions: side.useActions({ tagData, setTagData, latestTagDataRef: latest }), latest, tagData };
  });
  return {
    commits, rerender, unmount,
    get actions() { return result.current.actions; },
    get updaters() { return updaters; },
    get shown() { return result.current.tagData; },
    get library() { return result.current.latest.current; },
    /** The library as something other than this hook changed it. */
    set library(data: TagDataStructure) { result.current.latest.current = data; },
    record: (uri = side.uri): EntityRecord | undefined => recordsOf(side, result.current.latest.current)[uri],
    committed: (uri = side.uri) => commits.map((data) => recordsOf(side, data)[uri]),
    run: (edit: (actions: EntityActions) => unknown) => act(async () => { await edit(result.current.actions); }),
  };
}
